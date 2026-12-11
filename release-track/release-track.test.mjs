import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import {
  dropFromLedger,
  findBreakingUpstream,
  foldFixups,
  makeGit,
  newestStableTag,
  nextRobTag,
  parseLedger,
  readVitestReport,
  replay,
  replayList,
  runCheck,
} from "./lib.mjs";

const ledger = (entries, rows = "| 1 | a | x | y |\n| 2 | b | x | y |") =>
  `# Local patches\n\n| # | Patch | Upstream | Remove when |\n|---|---|---|---|\n${rows}\n\n\`\`\`release-track\n${JSON.stringify(entries, null, 2)}\n\`\`\`\n`;

function repo() {
  const dir = mkdtempSync(path.join(tmpdir(), "rt-test-"));
  const git = makeGit(dir);
  git("init", "-q", "-b", "main");
  git("config", "user.email", "t@example.com");
  git("config", "user.name", "t");
  git("config", "commit.gpgsign", "false");
  const commit = (message, files) => {
    for (const [name, text] of Object.entries(files)) writeFileSync(path.join(dir, name), text);
    git("add", "-A");
    git("commit", "-q", "-m", message);
    return git("rev-parse", "HEAD");
  };
  return { dir, git, commit };
}

test("picks the newest stable tag and ignores canaries and betas", () => {
  const tags = ["v2026.1202.0", "v2026.1207.0", "v2026.1209.0-beta.0", "v2026.1210.0-canary.1", "@paperclipai/shared@0.3.1", "v2026.1117.0"];
  assert.equal(newestStableTag(tags), "v2026.1207.0");
  assert.equal(newestStableTag(["v1.10.0", "v1.9.0"]), "v1.10.0");
  assert.equal(newestStableTag(["v1.0.0-canary.0"]), null);
});

test("numbers rob tags per upstream version", () => {
  const tags = ["v2026.1207.0-rob.1", "v2026.1207.0-rob.6", "v2026.1202.0-rob.2"];
  assert.equal(nextRobTag(tags, "v2026.1207.0"), "v2026.1207.0-rob.7");
  assert.equal(nextRobTag(tags, "v2026.1209.0"), "v2026.1209.0-rob.1");
});

test("reads the release-track block and rejects a malformed entry", () => {
  const entries = [{ row: 1, subjects: ["a"], check: { kind: "ancestor", commit: "abc" } }];
  assert.deepEqual(parseLedger(ledger(entries)), entries);
  assert.throws(() => parseLedger("# no block"), /no ```release-track block/);
  assert.throws(() => parseLedger(ledger([{ row: 1, subjects: ["a"], check: { kind: "guess" } }])), /check.kind/);
  assert.throws(() => parseLedger(ledger([{ row: 1, subjects: ["a"], check: { kind: "test" } }])), /needs files/);
});

test("dropping a row removes its table line and its block entry, and keeps the numbers", () => {
  const entries = [
    { row: 1, subjects: ["a"], check: { kind: "manual" } },
    { row: 2, subjects: ["b"], check: { kind: "manual" } },
  ];
  const after = dropFromLedger(ledger(entries), [1]);
  assert.doesNotMatch(after, /^\| 1 \|/m);
  assert.match(after, /^\| 2 \| b/m);
  assert.deepEqual(parseLedger(after).map((e) => e.row), [2]);
});

test("a vitest report with no test run is not a pass", () => {
  assert.deepEqual(readVitestReport(JSON.stringify({ numPassedTests: 0, numFailedTests: 0 })), { passed: 0, failed: 0 });
  assert.deepEqual(readVitestReport(JSON.stringify({ numPassedTests: 2, numFailedTests: 1, numFailedTestSuites: 0 })), { passed: 2, failed: 1 });
});

test("an ancestor check drops a backport once the tag contains the upstream commit", () => {
  const { git, commit } = repo();
  const fix = commit("upstream fix", { "a.txt": "1\n" });
  git("tag", "v1.0.0");
  const entry = { row: 9, subjects: ["backport"], check: { kind: "ancestor", commit: fix } };
  assert.equal(runCheck({ git, entry, tag: "v1.0.0" }).result, "drop");
  git("checkout", "-q", "-b", "old", `${fix}`);
  const other = commit("not yet upstream", { "b.txt": "1\n" });
  git("checkout", "-q", "main");
  assert.equal(runCheck({ git, entry: { ...entry, check: { kind: "ancestor", commit: other } }, tag: "v1.0.0" }).result, "keep");
});

test("a test check copies our test files onto the clean tag and drops the row only when tests pass", () => {
  const { dir, git, commit } = repo();
  commit("base", { "code.txt": "old\n" });
  git("tag", "v1.0.0");
  git("checkout", "-q", "-b", "stack");
  commit("patch", { "code.txt": "new\n", "patch.test.txt": "test\n" });
  git("checkout", "-q", "--detach", "v1.0.0");
  const entry = { row: 7, subjects: ["patch"], check: { kind: "test", files: ["patch.test.txt"], name: "x" } };
  const seen = [];
  const runTests = ({ tree, files }) => {
    seen.push(git("-C", tree, "status", "--porcelain").includes("patch.test.txt") && files[0]);
    return { passed: 1, failed: 0 };
  };
  assert.equal(runCheck({ git, entry, tag: "v1.0.0", stack: "stack", tree: dir, runTests }).result, "drop");
  assert.deepEqual(seen, ["patch.test.txt"]);
  // The test file is gone again and the tree is clean.
  assert.equal(git("status", "--porcelain"), "");
  const failing = () => ({ passed: 0, failed: 0 });
  assert.equal(runCheck({ git, entry, tag: "v1.0.0", stack: "stack", tree: dir, runTests: failing }).result, "keep");
});

test("the replay flattens merges, folds fixups, skips ledger-only commits and drops rows", () => {
  const { git, commit } = repo();
  commit("base", { "a.txt": "a\n", "PATCHES.md": "ledger 0\n" });
  git("tag", "v1.0.0");
  git("checkout", "-q", "-b", "stack");
  commit("patch one", { "one.txt": "1\n" });
  commit("docs: ledger", { "PATCHES.md": "ledger 1\n" });
  git("checkout", "-q", "-b", "pr");
  commit("patch two", { "two.txt": "2\n" });
  commit("fixup! patch one", { "one.txt": "1 fixed\n" });
  git("checkout", "-q", "stack");
  git("merge", "-q", "--no-ff", "-m", "Merge pull request #1", "pr");
  commit("backport", { "b.txt": "b\n" });

  const list = replayList({ git, oldBase: "v1.0.0", stack: "stack", dropSubjects: ["backport"] });
  assert.deepEqual(list.map((c) => c.subject), ["patch one", "fixup! patch one", "patch two"]);

  const result = replay({ git, onto: "v1.0.0", list, ledger: "ledger final\n" });
  assert.equal(result.ok, true);
  const subjects = git("log", "--format=%s", `v1.0.0..${result.sha}`).split("\n").reverse();
  assert.deepEqual(subjects, ["patch one", "patch two", "docs(patches): ledger for v1.0.0"]);
  assert.equal(git("show", `${result.sha}:one.txt`), "1 fixed");
  assert.equal(git.raw("show", `${result.sha}:PATCHES.md`), "ledger final\n");
  assert.equal(git.try("show", `${result.sha}:b.txt`).ok, false);
});

test("a conflict names the patch, and the bisect names the upstream commit that broke it", () => {
  const { git, commit } = repo();
  commit("base", { "a.txt": "one\n" });
  git("tag", "v1.0.0");
  git("checkout", "-q", "-b", "upstream");
  commit("upstream 1", { "u1.txt": "x\n" });
  const breaking = commit("upstream 2 rewrites a", { "a.txt": "upstream\n" });
  commit("upstream 3", { "u3.txt": "x\n" });
  git("tag", "v1.1.0");
  git("checkout", "-q", "-b", "stack", "v1.0.0");
  commit("clean patch", { "c.txt": "c\n" });
  commit("patch on a", { "a.txt": "ours\n" });

  const list = replayList({ git, oldBase: "v1.0.0", stack: "stack" });
  const result = replay({ git, onto: "v1.1.0", list });
  assert.equal(result.ok, false);
  assert.equal(result.conflict.subject, "patch on a");
  assert.deepEqual(result.conflict.files, ["a.txt"]);

  const culprit = findBreakingUpstream({ git, oldBase: "v1.0.0", tag: "v1.1.0", list, index: result.conflict.index });
  assert.equal(culprit.sha, breaking);
  assert.equal(culprit.subject, "upstream 2 rewrites a");
});

test("a fixup that moves a patch away from an upstream edit lets the patch replay", () => {
  const { git, commit } = repo();
  commit("base", { "list.txt": "a\nb\nc\nd\ne\nf\n" });
  git("tag", "v1.0.0");
  git("checkout", "-q", "-b", "upstream");
  commit("upstream adds after b", { "list.txt": "a\nb\nupstream\nc\nd\ne\nf\n" });
  git("tag", "v1.1.0");
  git("checkout", "-q", "-b", "stack", "v1.0.0");
  const patch = commit("patch adds after b", { "list.txt": "a\nb\nours\nc\nd\ne\nf\n" });
  commit("other patch", { "other.txt": "x\n" });
  commit("fixup! patch adds after b", { "list.txt": "a\nb\nc\nd\ne\nours\nf\n" });

  const list = replayList({ git, oldBase: "v1.0.0", stack: "stack" });
  assert.equal(replay({ git, onto: "v1.1.0", list }).ok, false);

  const folded = foldFixups({ git, oldBase: "v1.0.0", list });
  assert.deepEqual(folded.map((c) => c.subject), ["patch adds after b", "other patch"]);
  assert.equal(folded[0].source, patch);
  const result = replay({ git, onto: "v1.1.0", list: folded });
  assert.equal(result.ok, true);
  assert.equal(git("show", `${result.sha}:list.txt`), "a\nb\nupstream\nc\nd\ne\nours\nf");
  assert.deepEqual(git("log", "--format=%s", `v1.1.0..${result.sha}`).split("\n").reverse(), ["patch adds after b", "other patch"]);
});

test("a folded patch that still conflicts is reported by its own commit", () => {
  const { git, commit } = repo();
  commit("base", { "a.txt": "one\n" });
  git("tag", "v1.0.0");
  git("checkout", "-q", "-b", "upstream");
  commit("upstream rewrites a", { "a.txt": "upstream\n" });
  git("tag", "v1.1.0");
  git("checkout", "-q", "-b", "stack", "v1.0.0");
  const patch = commit("patch on a", { "a.txt": "ours\n" });
  commit("fixup! patch on a", { "a.txt": "ours, fixed\n" });

  const folded = foldFixups({ git, oldBase: "v1.0.0", list: replayList({ git, oldBase: "v1.0.0", stack: "stack" }) });
  const result = replay({ git, onto: "v1.1.0", list: folded });
  assert.equal(result.ok, false);
  assert.equal(result.conflict.sha, patch);
  assert.equal(result.conflict.subject, "patch on a");
});

test("a change upstream already has replays to nothing and is skipped", () => {
  const { git, commit } = repo();
  commit("base", { "a.txt": "one\n" });
  git("tag", "v1.0.0");
  git("checkout", "-q", "-b", "upstream");
  commit("upstream takes our fix", { "fix.txt": "fixed\n" });
  git("tag", "v1.1.0");
  git("checkout", "-q", "-b", "stack", "v1.0.0");
  commit("our fix", { "fix.txt": "fixed\n" });
  const result = replay({ git, onto: "v1.1.0", list: replayList({ git, oldBase: "v1.0.0", stack: "stack" }) });
  assert.equal(result.ok, true);
  assert.equal(git("rev-parse", result.sha), git("rev-parse", "v1.1.0"));
});

test("the replay adds no ledger commit when the ledger is already right, trailing newline included", () => {
  const { git, commit } = repo();
  commit("base", { "PATCHES.md": "ledger\n" });
  git("tag", "v1.0.0");
  git("checkout", "-q", "-b", "stack");
  commit("patch", { "p.txt": "p\n" });
  const list = replayList({ git, oldBase: "v1.0.0", stack: "stack" });
  const same = replay({ git, onto: "v1.0.0", list, ledger: git.raw("cat-file", "blob", "stack:PATCHES.md") });
  assert.equal(git("rev-parse", `${same.sha}^{tree}`), git("rev-parse", "stack^{tree}"));
  assert.equal(git("log", "-1", "--format=%s", same.sha), "patch");
});

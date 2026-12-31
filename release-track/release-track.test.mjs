import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import {
  findBreakingUpstream,
  makeGit,
  newestStableTag,
  nextRobTag,
  parseEntry,
  PINS,
  PINS_SCRIPT,
  readLedger,
  readVitestReport,
  replay,
  replayList,
  runCheck,
} from "./lib.mjs";

const entryFile = (entry, text = "Bug fix. x") => `# Patch\n\n${text}\n\n## Removal check\n\n\`\`\`release-track\n${JSON.stringify(entry, null, 2)}\n\`\`\`\n`;
const manual = (subject) => entryFile({ subjects: [subject], check: { kind: "manual" } });

function repo() {
  const dir = mkdtempSync(path.join(tmpdir(), "rt-test-"));
  const git = makeGit(dir);
  git("init", "-q", "-b", "main");
  git("config", "user.email", "t@example.com");
  git("config", "user.name", "t");
  git("config", "commit.gpgsign", "false");
  const commit = (message, files) => {
    for (const [name, text] of Object.entries(files)) {
      const file = path.join(dir, name);
      mkdirSync(path.dirname(file), { recursive: true });
      if (text === null) rmSync(file);
      else writeFileSync(file, text);
    }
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

test("reads a patch file's release-track block and rejects a malformed one by file name", () => {
  const entry = { subjects: ["a"], check: { kind: "ancestor", commit: "abc" } };
  assert.deepEqual(parseEntry("wake-hold", entryFile(entry)), { row: "wake-hold", ...entry });
  assert.throws(() => parseEntry("wake-hold", "# no block"), /fork-patches\/wake-hold\.md: needs one ```release-track block, has 0/);
  assert.throws(() => parseEntry("a", entryFile(entry) + entryFile(entry)), /has 2/);
  assert.throws(() => parseEntry("a", "```release-track\n{,}\n```\n"), /a\.md: the release-track block is not JSON/);
  assert.throws(() => parseEntry("a", entryFile({ subjects: [], check: entry.check })), /subjects must list/);
  assert.throws(() => parseEntry("a", entryFile({ subjects: ["a"], check: { kind: "guess" } })), /check.kind/);
  assert.throws(() => parseEntry("a", entryFile({ subjects: ["a"], check: { kind: "ancestor" } })), /needs commit/);
  assert.throws(() => parseEntry("a", entryFile({ subjects: ["a"], check: { kind: "test" } })), /needs files/);
});

test("two branches that each add a patch merge one after the other, and the ledger has both", () => {
  const { git, commit } = repo();
  commit("base", { "PATCHES.md": "rules\n", "fork-patches/2-old.md": manual("old") });
  git("checkout", "-q", "-b", "one");
  commit("patch one", { "one.txt": "1\n", "fork-patches/one.md": manual("patch one") });
  git("checkout", "-q", "-b", "two", "main");
  commit("patch two", { "two.txt": "2\n", "fork-patches/10-two.md": manual("patch two") });
  git("checkout", "-q", "main");
  git("merge", "-q", "--no-ff", "-m", "Merge one", "one");
  git("merge", "-q", "--no-ff", "-m", "Merge two", "two");
  assert.deepEqual(readLedger({ git, ref: "main" }).map(({ row, subjects }) => [row, subjects[0]]), [["2-old", "old"], ["10-two", "patch two"], ["one", "patch one"]]);
});

test("a stack with no patch files is an error, not an empty ledger", () => {
  const { git, commit } = repo();
  commit("base", { "PATCHES.md": "rules\n" });
  assert.throws(() => readLedger({ git, ref: "main" }), /no patch files/);
});

test("the replay ends with the stack's ledger without the dropped rows, whatever the commits did to it", () => {
  const { git, commit } = repo();
  commit("base", { "a.txt": "a\n" });
  git("tag", "v1.0.0");
  git("checkout", "-q", "-b", "stack");
  commit("patch one", { "one.txt": "1\n", "PATCHES.md": "| 1 | one |\n" });
  commit("patch two", { "two.txt": "2\n", "PATCHES.md": "| 1 | one |\n| 2 | two |\n" });
  commit("docs: one file per patch", { "PATCHES.md": "rules\n", "fork-patches/1-one.md": manual("patch one"), "fork-patches/2-two.md": manual("patch two") });
  // Both edit ledger files that only the ledger commit above added, and the second deletes one.
  commit("fixup! patch one", { "one.txt": "1 fixed\n", "fork-patches/1-one.md": `${manual("patch one")}fixed\n` });
  commit("patch three", { "three.txt": "3\n", "fork-patches/2-two.md": null, "fork-patches/three.md": manual("patch three") });
  commit("docs: two is back", { "fork-patches/2-two.md": manual("patch two") });

  const list = replayList({ git, oldBase: "v1.0.0", stack: "stack", dropSubjects: ["patch two"] });
  assert.deepEqual(list.map((c) => c.subject), ["patch one", "fixup! patch one", "patch three"]);
  // HEAD, as the workflow passes it: the replay's worktree has another HEAD.
  const result = replay({ git, onto: "v1.0.0", list, ledger: { ref: "HEAD", drop: ["2-two"] } });
  assert.equal(result.ok, true);
  assert.equal(git("log", "-1", "--format=%s", result.sha), "docs(patches): ledger for v1.0.0");
  assert.equal(git("diff", "--name-status", "stack", result.sha), "D\tfork-patches/2-two.md\nD\ttwo.txt");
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
  commit("docs: ledger", { "PATCHES.md": "ledger 1\n", "fork-patches/one.md": "one\n" });
  git("checkout", "-q", "-b", "pr");
  commit("patch two", { "two.txt": "2\n" });
  commit("fixup! patch one", { "one.txt": "1 fixed\n" });
  git("checkout", "-q", "stack");
  git("merge", "-q", "--no-ff", "-m", "Merge pull request #1", "pr");
  commit("backport", { "b.txt": "b\n" });

  const list = replayList({ git, oldBase: "v1.0.0", stack: "stack", dropSubjects: ["backport"] });
  assert.deepEqual(list.map((c) => c.subject), ["patch one", "fixup! patch one", "patch two"]);

  const result = replay({ git, onto: "v1.0.0", list, ledger: { ref: "stack" } });
  assert.equal(result.ok, true);
  const subjects = git("log", "--format=%s", `v1.0.0..${result.sha}`).split("\n").reverse();
  assert.deepEqual(subjects, ["patch one", "patch two", "docs(patches): ledger for v1.0.0"]);
  assert.equal(git("show", `${result.sha}:one.txt`), "1 fixed");
  assert.equal(git.raw("show", `${result.sha}:PATCHES.md`), "ledger 1\n");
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

test("a fixup that moves a patch off upstream's lines clears the conflict, and the bisect sees the fixup", () => {
  const { git, commit } = repo();
  commit("base", { "a.txt": "1\n2\n3\n4\n" });
  git("tag", "v1.0.0");
  git("checkout", "-q", "-b", "upstream");
  commit("upstream edits line 1", { "a.txt": "1 upstream\n2\n3\n4\n" });
  git("tag", "v1.1.0");
  git("checkout", "-q", "-b", "stack", "v1.0.0");
  commit("patch", { "a.txt": "1\nours\n2\n3\n4\n" });
  commit("clean patch", { "c.txt": "c\n" });
  commit("fixup! patch", { "a.txt": "1\n2\n3\nours\n4\n" });

  const list = replayList({ git, oldBase: "v1.0.0", stack: "stack" });
  const result = replay({ git, onto: "v1.1.0", list });
  assert.equal(result.ok, true);
  const subjects = git("log", "--format=%s", `v1.1.0..${result.sha}`).split("\n").reverse();
  assert.deepEqual(subjects, ["patch", "clean patch"]);
  assert.equal(git.raw("show", `${result.sha}:a.txt`), "1 upstream\n2\n3\nours\n4\n");

  // A patch whose fixup does not clear the conflict is still named, and its
  // index covers the fixup so the caller drops both and the bisect sees both.
  commit("fixup! patch", { "a.txt": "1 ours\n2\n3\nours\n4\n" });
  const broken = replayList({ git, oldBase: "v1.0.0", stack: "stack" });
  const failed = replay({ git, onto: "v1.1.0", list: broken });
  assert.equal(failed.ok, false);
  assert.equal(failed.conflict.subject, "patch");
  assert.equal(broken[failed.conflict.index].fixupOf, "patch");
});

test("a fixup folds into its patch when only PATCHES.md conflicts between them", () => {
  const { git, commit } = repo();
  commit("base", { "a.txt": "1\n2\n3\n4\n", "PATCHES.md": "rows\n" });
  git("tag", "v1.0.0");
  git("checkout", "-q", "-b", "upstream");
  commit("upstream edits line 1", { "a.txt": "1 upstream\n2\n3\n4\n" });
  git("tag", "v1.1.0");
  git("checkout", "-q", "-b", "stack", "v1.0.0");
  commit("patch", { "a.txt": "1\nours\n2\n3\n4\n", "PATCHES.md": "rows\npatch row\n" });
  commit("docs: another row", { "PATCHES.md": "rows\npatch row\nanother row\n" });
  commit("fixup! patch", { "a.txt": "1\n2\n3\nours\n4\n", "PATCHES.md": "rows\npatch row fixed\nanother row\n" });

  const list = replayList({ git, oldBase: "v1.0.0", stack: "stack" });
  const result = replay({ git, onto: "v1.1.0", list });
  assert.equal(result.ok, true);
  assert.equal(git.raw("show", `${result.sha}:a.txt`), "1 upstream\n2\n3\nours\n4\n");
});

test("a git error in a cherry-pick stops the replay with that error, not with a conflict", () => {
  for (const broken of ["patch", "fixup! patch"]) {
    const { dir, git, commit } = repo();
    commit("base", { "a.txt": "1\n" });
    git("tag", "v1.0.0");
    git("checkout", "-q", "-b", "stack");
    commit("patch", { "a.txt": "1\n2\n" });
    if (broken !== "patch") commit(broken, { "a.txt": "1\n2\n3\n" });
    const list = replayList({ git, oldBase: "v1.0.0", stack: "stack" });
    // Git cannot read the file that the last commit writes.
    const blob = git("rev-parse", "stack:a.txt");
    rmSync(path.join(dir, ".git/objects", blob.slice(0, 2), blob.slice(2)));
    assert.throws(
      () => replay({ git, onto: "v1.0.0", list }),
      (error) => error.message.includes(`(${broken}) failed without a conflict:`) && error.message.includes(blob),
      broken,
    );
  }
});

const CLI = fileURLToPath(new URL("./cli.mjs", import.meta.url));
function cli(cwd, ...args) {
  const env = { ...process.env };
  delete env.GITHUB_OUTPUT;
  delete env.GITHUB_STEP_SUMMARY;
  return spawnSync("node", [CLI, ...args], { cwd, env, encoding: "utf8" });
}

// A stack whose second patch adds a line below the first patch's line.
function stackOfTwo() {
  const r = repo();
  r.commit("base", { "a.txt": "1\n2\n", "fork-patches/p.md": manual("patch one") });
  r.git("tag", "v1.0.0");
  r.git("checkout", "-q", "-b", "stack");
  r.commit("patch one", { "a.txt": "1\none\n2\n" });
  r.commit("patch two", { "a.txt": "1\none\ntwo\n2\n" });
  return r;
}

test("check passes a stack whose fixup folds into its patch", () => {
  const { dir, commit } = stackOfTwo();
  commit("patch three", { "c.txt": "c\n" });
  commit("fixup! patch three", { "c.txt": "c fixed\n" });
  const result = cli(dir, "check", "--stack", "HEAD");
  assert.equal(result.status, 0, result.stderr);
  assert.match(result.stdout, /replays onto its own base `v1\.0\.0`/);
});

test("check fails a cleanly merged PR whose fixup edits a later patch's line, and names the fixup and the file", () => {
  const { dir, git, commit } = stackOfTwo();
  git("checkout", "-q", "-b", "pr");
  const fixup = commit("fixup! patch one", { "a.txt": "1\none\ntwo fixed\n2\n" });
  git("checkout", "-q", "stack");
  git("merge", "-q", "--no-ff", "-m", "Merge pull request #1", "pr");
  const result = cli(dir, "check", "--stack", "HEAD");
  assert.equal(result.status, 1, result.stderr);
  assert.ok(result.stdout.includes(`**Conflict** in \`fixup! patch one\` (\`${fixup.slice(0, 10)}\`), files: \`a.txt\`.`), result.stdout);
});

test("check fails when the replay loses a fixup without a conflict, and names only the files that lost it", () => {
  const { dir, commit } = stackOfTwo();
  commit("fixup! patch one", { "a.txt": "1\none\n2\n" });
  commit("docs: ledger", { "fork-patches/p.md": `${manual("patch one")}more\n` });
  const result = cli(dir, "check", "--stack", "HEAD");
  assert.equal(result.status, 1, result.stderr);
  assert.match(result.stdout, /differ from the stack after the replay:\n\n- `a\.txt`\n\n/);
});

test("check passes when only the ledger and the SDK pins differ after the replay", () => {
  const { dir, git, commit } = repo();
  commit("base", { "a.txt": "a\n", [PINS]: "{}\n", "fork-patches/p.md": manual("patch one") });
  git("tag", "v1.0.0");
  git("checkout", "-q", "-b", "stack");
  commit("patch one", { "one.txt": "1\n", [PINS]: "{ \"one\": 1 }\n" });
  commit("patch two", { "two.txt": "2\n", [PINS]: "{ \"two\": 2 }\n" });
  // Conflicts in the pins, so the replay keeps the side it already has.
  commit("fixup! patch one", { "one.txt": "1 fixed\n", [PINS]: "{ \"fixed\": 3 }\n" });
  commit("docs: ledger", { "PATCHES.md": "rules\n" });
  const result = cli(dir, "check", "--stack", "HEAD");
  assert.equal(result.status, 0, result.stdout + result.stderr);
});

test("check names the fixups behind a conflict that shows in a later patch, and no other fixup", () => {
  const { dir, git, commit } = repo();
  commit("base", { "a.txt": "1\n2\n" });
  git("tag", "v1.0.0");
  git("checkout", "-q", "-b", "stack");
  commit("patch one", { "one.txt": "1\n" });
  const beforeTwo = commit("fixup! patch one", { "a.txt": "1 one\n2\n" });
  const two = commit("patch two", { "a.txt": "1 one\n2 two\n" });
  commit("fixup! patch one", { "a.txt": "1 one\n2\n" });
  // Applies on patch one, because the fixup above took patch two's line out.
  const rewrite = commit("fixup! patch one", { "a.txt": "1 one\n2 fixed\n" });
  const otherFile = commit("fixup! patch one", { "b.txt": "b\n" });
  const result = cli(dir, "check", "--stack", "HEAD");
  assert.equal(result.status, 1, result.stderr);
  const short = (sha) => sha.slice(0, 10);
  assert.ok(result.stdout.includes(`**Conflict** in \`patch two\` (\`${short(two)}\`), files: \`a.txt\`.`), result.stdout);
  assert.ok(result.stdout.includes(`- \`fixup! patch one\` (\`${short(rewrite)}\`)`), result.stdout);
  assert.ok(!result.stdout.includes(short(beforeTwo)), result.stdout);
  assert.ok(!result.stdout.includes(short(otherFile)), result.stdout);
});

test("prepare reports a conflict when the tag is the stack's own base", () => {
  const { dir, commit } = stackOfTwo();
  const fixup = commit("fixup! patch one", { "a.txt": "1\none\ntwo fixed\n2\n" });
  const out = path.join(mkdtempSync(path.join(tmpdir(), "rt-out-")), "prepare.json");
  const prepared = cli(dir, "prepare", "--stack", "HEAD", "--tag", "v1.0.0", "--old-base", "v1.0.0", "--out", out);
  assert.equal(prepared.status, 0, prepared.stderr);
  assert.match(prepared.stdout, /rebase_ok=false/);
  const { rebase } = JSON.parse(readFileSync(out, "utf8"));
  assert.equal(rebase.conflict.sha, fixup);
  assert.deepEqual(rebase.conflict.files, ["a.txt"]);
  assert.equal(rebase.culprit, null);

  const report = cli(dir, "report", "--prepare", out, "--out", `${out}.report`);
  assert.equal(report.status, 1, report.stderr);
  assert.match(report.stdout, /\*\*Conflict\*\* in `fixup! patch one`/);
  assert.match(report.stdout, /No upstream commit is to blame/);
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

test("the replay adds no ledger commit when the ledger is already right", () => {
  const { git, commit } = repo();
  commit("base", { "PATCHES.md": "ledger\n", "fork-patches/p.md": "p\n" });
  git("tag", "v1.0.0");
  git("checkout", "-q", "-b", "stack");
  commit("patch", { "p.txt": "p\n" });
  const list = replayList({ git, oldBase: "v1.0.0", stack: "stack" });
  const same = replay({ git, onto: "v1.0.0", list, ledger: { ref: "stack" } });
  assert.equal(git("rev-parse", `${same.sha}^{tree}`), git("rev-parse", "stack^{tree}"));
  assert.equal(git("log", "-1", "--format=%s", same.sha), "patch");
});

test("a conflict only in the SDK pins resolves, and the replay regenerates them before the ledger", () => {
  const { dir, git, commit } = repo();
  mkdirSync(path.join(dir, "tests/runner-e2e"), { recursive: true });
  // Stands in for upstream's pins script: pins src.txt's blob hash.
  const script = `import { execFileSync } from "node:child_process"; import { writeFileSync } from "node:fs";
const hash = execFileSync("git", ["rev-parse", process.argv[2] + ":src.txt"], { encoding: "utf8" }).trim();
if (process.argv[3] === "--write") writeFileSync("${PINS}", JSON.stringify({ "src.txt": hash, other: "upstream" }) + "\\n");\n`;
  commit("base", { "src.txt": "base\n", [PINS]: "{}\n", [PINS_SCRIPT]: script, "PATCHES.md": "ledger\n" });
  git("tag", "v1.0.0");
  git("checkout", "-q", "-b", "upstream");
  commit("upstream repins", { "u.txt": "u\n", [PINS]: "{ \"upstream\": 1 }\n" });
  git("tag", "v1.1.0");
  git("checkout", "-q", "-b", "stack", "v1.0.0");
  commit("patch on src", { "src.txt": "ours\n" });
  commit("pins for the patch", { [PINS]: "{ \"hand\": 1 }\n" });
  commit("docs: ledger", { "fork-patches/src.md": "src\n" });

  const list = replayList({ git, oldBase: "v1.0.0", stack: "stack" });
  const result = replay({ git, onto: "v1.1.0", list, ledger: { ref: "stack" } });
  assert.equal(result.ok, true);
  const subjects = git("log", "--format=%s", `v1.1.0..${result.sha}`).split("\n").reverse();
  assert.deepEqual(subjects, ["patch on src", "test(runner-e2e): SDK public input pins for v1.1.0", "docs(patches): ledger for v1.1.0"]);
  const pins = JSON.parse(git("show", `${result.sha}:${PINS}`));
  assert.equal(pins["src.txt"], git("rev-parse", `${result.sha}:src.txt`));
});

test("the bisect does not regenerate the SDK pins, so an upstream commit whose pins script refuses still bisects", () => {
  const { dir, git, commit } = repo();
  mkdirSync(path.join(dir, "tests/runner-e2e"), { recursive: true });
  // Stands in for upstream's pins script on a commit whose lockfile is not reviewed.
  const refuses = `throw new Error("SDK public input synchronization refused");\n`;
  const writes = `import { writeFileSync } from "node:fs"; writeFileSync("${PINS}", "{}\\n");\n`;
  commit("base", { "a.txt": "one\n", [PINS]: "{}\n", [PINS_SCRIPT]: writes });
  git("tag", "v1.0.0");
  git("checkout", "-q", "-b", "upstream");
  commit("u1 lockfile without review", { "u1.txt": "u\n", [PINS_SCRIPT]: refuses });
  const breaking = commit("u2 rewrites a.txt", { "a.txt": "upstream\n" });
  commit("u3 reviews the lockfile", { "u3.txt": "u\n", [PINS_SCRIPT]: writes });
  git("tag", "v1.1.0");
  git("checkout", "-q", "-b", "stack", "v1.0.0");
  commit("patch on a", { "a.txt": "ours\n" });

  const list = replayList({ git, oldBase: "v1.0.0", stack: "stack" });
  const result = replay({ git, onto: "v1.1.0", list });
  assert.equal(result.ok, false);
  const culprit = findBreakingUpstream({ git, oldBase: "v1.0.0", tag: "v1.1.0", list, index: result.conflict.index });
  assert.equal(culprit.sha, breaking);
});

test("a conflict in the SDK pins and another file still stops the replay", () => {
  const { dir, git, commit } = repo();
  mkdirSync(path.join(dir, "tests/runner-e2e"), { recursive: true });
  commit("base", { "a.txt": "one\n", [PINS]: "{}\n" });
  git("tag", "v1.0.0");
  git("checkout", "-q", "-b", "upstream");
  commit("upstream", { "a.txt": "upstream\n", [PINS]: "{ \"u\": 1 }\n" });
  git("tag", "v1.1.0");
  git("checkout", "-q", "-b", "stack", "v1.0.0");
  commit("patch", { "a.txt": "ours\n", [PINS]: "{ \"o\": 1 }\n" });
  const result = replay({ git, onto: "v1.1.0", list: replayList({ git, oldBase: "v1.0.0", stack: "stack" }) });
  assert.equal(result.ok, false);
  assert.deepEqual(result.conflict.files.sort(), ["a.txt", PINS].sort());
});

test("the tracks ship on the gate's regression verdict, not on its Quality report", () => {
  const read = (name) => readFileSync(new URL(`../.github/workflows/${name}`, import.meta.url), "utf8");
  assert.match(read("patch-gate.yml"), /outputs:\n\s+verdict:\n\s+value: \$\{\{ jobs\.compare\.outputs\.verdict \}\}/);
  for (const [file, job] of [["release-track.yml", "ship"], ["main-track.yml", "publish"]]) {
    const workflow = read(file);
    const block = workflow.slice(workflow.indexOf(`\n  ${job}:\n`), workflow.indexOf("runs-on:", workflow.indexOf(`\n  ${job}:\n`)));
    assert.match(block, /needs\.gate\.outputs\.verdict == 'pass'/, `${file} ${job}`);
    assert.doesNotMatch(block, /needs\.gate\.result == 'success'/, `${file} ${job}`);
  }
});

import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { makeGit, replayList } from "./lib.mjs";
import { mainChecks, mainTagMessage, mainVersion, mainWarnings, nextMainTag, readMainTagMessage, replayEach } from "./main.mjs";

function repo() {
  const dir = mkdtempSync(path.join(tmpdir(), "mt-test-"));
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
  return { git, commit };
}

test("the main version is the newest canary's, or the date without one", () => {
  const tags = ["canary/v2026.1210.0-canary.9", "canary/v2026.1211.0-canary.929700", "canary/v2026.1211.0-canary.12", "v2026.1207.0", "canary/junk"];
  assert.equal(mainVersion(tags), "v2026.1211.0");
  assert.equal(mainVersion(["v2026.1207.0"], new Date("2026-03-04T23:00:00Z")), "v2026.0304.0");
});

test("main tags count up per upstream commit", () => {
  const sha = "1943c6936592221ff9717ce686f469b7eabf1458";
  const tags = ["v2026.1211.0-main.1943c69-rob.1", "v2026.1211.0-main.1943c69-rob.2", "v2026.1211.0-main.aaaaaaa-rob.5", "v2026.1207.0-rob.8"];
  assert.equal(nextMainTag(tags, "v2026.1211.0", sha), "v2026.1211.0-main.1943c69-rob.3");
  assert.equal(nextMainTag(tags, "v2026.1211.0", "b".repeat(40)), "v2026.1211.0-main.bbbbbbb-rob.1");
});

test("the tag message records the upstream commit and the stack it was built from", () => {
  const upstream = "1".repeat(40);
  const stack = "2".repeat(40);
  const message = mainTagMessage({ tag: "v1-main.1111111-rob.1", upstream, stack, runUrl: "https://example.com/run" });
  assert.deepEqual(readMainTagMessage(message), { upstream, stack });
  assert.deepEqual(readMainTagMessage("a release tag"), { upstream: null, stack: null });
});

test("a run names every patch that no longer applies, each with the upstream commit that broke it", () => {
  const { git, commit } = repo();
  commit("base", { "a.txt": "a\n", "b.txt": "b\n" });
  git("tag", "v1.0.0");
  git("checkout", "-q", "-b", "upstream");
  const breaksA = commit("upstream rewrites a", { "a.txt": "upstream a\n" });
  commit("upstream other", { "u.txt": "u\n" });
  const breaksB = commit("upstream rewrites b", { "b.txt": "upstream b\n" });
  git("checkout", "-q", "-b", "stack", "v1.0.0");
  commit("patch a", { "a.txt": "ours a\n" });
  commit("patch clean", { "c.txt": "c\n" });
  commit("patch b", { "b.txt": "ours b\n" });
  commit("fixup! patch a", { "a.txt": "ours a, fixed\n" });

  const entries = [
    { row: 1, subjects: ["patch a"] },
    { row: 2, subjects: ["patch clean"] },
    { row: 3, subjects: ["patch b"] },
  ];
  const list = replayList({ git, oldBase: "v1.0.0", stack: "stack" });
  const result = replayEach({ git, oldBase: "v1.0.0", onto: "upstream", list, entries });
  assert.equal(result.ok, false);
  assert.deepEqual(
    result.conflicts.map(({ row, subject, culprit }) => [row, subject, culprit.sha]),
    [
      [1, "patch a", breaksA],
      [3, "patch b", breaksB],
    ],
  );

  const warnings = mainWarnings({ conflicts: result.conflicts, entries, upstreamRange: null });
  assert.deepEqual(
    warnings.map(({ row, cause, upstreamCommit }) => [row, cause, upstreamCommit.subject]),
    [
      [1, "conflict", "upstream rewrites a"],
      [3, "conflict", "upstream rewrites b"],
    ],
  );
});

test("a clean main replay gives the candidate", () => {
  const { git, commit } = repo();
  commit("base", { "a.txt": "a\n" });
  git("tag", "v1.0.0");
  git("checkout", "-q", "-b", "upstream");
  commit("upstream work", { "u.txt": "u\n" });
  git("checkout", "-q", "-b", "stack", "v1.0.0");
  commit("patch", { "p.txt": "p\n" });
  const list = replayList({ git, oldBase: "v1.0.0", stack: "stack" });
  const result = replayEach({ git, oldBase: "v1.0.0", onto: "upstream", list, entries: [] });
  assert.equal(result.ok, true);
  assert.equal(git("rev-parse", `${result.sha}^`), git("rev-parse", "upstream"));
});

test("a gate regression warns on its patch's row with the upstream range", () => {
  const entries = [{ row: 4, subjects: ["fix(ssh): stop"] }];
  const gateReport = { culprits: [{ patchIndex: 2, sha: "abc", subject: "fix(ssh): stop", introduced: 3 }] };
  const upstreamRange = { from: "1".repeat(40), to: "2".repeat(40) };
  assert.deepEqual(mainWarnings({ gateReport, entries, upstreamRange }), [
    { row: 4, cause: "gate", commit: "abc", subject: "fix(ssh): stop", regressions: 3, upstreamCommit: null, upstreamRange },
  ]);
});

test("a patch that fails only because an earlier broken patch came out is not blamed on upstream", () => {
  const { git, commit } = repo();
  commit("base", { "a.txt": "a\n" });
  git("tag", "v1.0.0");
  git("checkout", "-q", "-b", "upstream");
  commit("upstream rewrites a", { "a.txt": "upstream a\n" });
  git("checkout", "-q", "-b", "stack", "v1.0.0");
  commit("patch a", { "a.txt": "ours a\n", "new.txt": "1\n" });
  commit("patch on top of a", { "new.txt": "2\n" });
  const entries = [
    { row: 1, subjects: ["patch a"] },
    { row: 2, subjects: ["patch on top of a"] },
  ];
  const list = replayList({ git, oldBase: "v1.0.0", stack: "stack" });
  const result = replayEach({ git, oldBase: "v1.0.0", onto: "upstream", list, entries });
  const warnings = mainWarnings({ conflicts: result.conflicts, entries, upstreamRange: null });
  assert.deepEqual(
    warnings.map(({ row, cause, dependsOn, upstreamCommit }) => [row, cause, dependsOn, upstreamCommit?.subject ?? null]),
    [
      [1, "conflict", [], "upstream rewrites a"],
      [2, "depends-on-broken-patch", [1], null],
    ],
  );
});

test("a patch whose ancestor check passes on upstream comes out of the main replay; other checks do not run", () => {
  const { git, commit } = repo();
  commit("base", { "a.txt": "a\n" });
  git("tag", "v1.0.0");
  git("checkout", "-q", "-b", "upstream");
  const supersedes = commit("upstream fixes a its own way", { "a.txt": "upstream a\n" });
  git("checkout", "-q", "-b", "stack", "v1.0.0");
  commit("patch a", { "a.txt": "ours a\n" });
  commit("patch kept", { "k.txt": "k\n" });
  commit("patch tested", { "t.txt": "t\n" });

  const entries = [
    { row: 1, subjects: ["patch a"], check: { kind: "ancestor", commit: supersedes } },
    { row: 2, subjects: ["patch kept"], check: { kind: "ancestor", commit: null } },
    { row: 3, subjects: ["patch tested"], check: { kind: "test", files: ["t.test.ts"], name: "t" } },
  ];
  // Row 2 names a commit upstream has not got yet: one on the stack only.
  entries[1].check.commit = git("rev-parse", "stack~1");
  const { checks, dropRows } = mainChecks({ git, entries, upstream: "upstream" });
  assert.deepEqual(dropRows, [1]);
  assert.deepEqual(
    checks.map(({ row, kind, result }) => [row, kind, result]),
    [
      [1, "ancestor", "drop"],
      [2, "ancestor", "keep"],
    ],
  );

  const dropSubjects = entries.filter((entry) => dropRows.includes(entry.row)).flatMap((entry) => entry.subjects);
  const list = replayList({ git, oldBase: "v1.0.0", stack: "stack", dropSubjects });
  const result = replayEach({ git, oldBase: "v1.0.0", onto: "upstream", list, entries });
  assert.equal(result.ok, true);
  assert.deepEqual(git("log", "--format=%s", `upstream..${result.sha}`).split("\n"), ["patch tested", "patch kept"]);
});

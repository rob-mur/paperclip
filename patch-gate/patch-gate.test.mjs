import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";
import { BISECT_PROBES, BISECT_ROUNDS, compareLane, compareStack, renderSummary } from "./compare-lib.mjs";
import { orderSpecs } from "./file-order-preload.mjs";
import { selectionManifest } from "./lanes.mjs";
import { parseChangedLines, parseFileOrder, parsePolicyFindings, parseProfile, parseStalledFiles, parseTscErrors } from "./parse.mjs";

const lane = (tree, checks, findings = []) => ({ schema: "patch-gate.lane@1", lane: "server-1of8", tree, checks, findings });
const untouched = { changedFiles: [], changedLines: {} };

test("a check failing on base and with the patches is not ours", () => {
  const result = compareLane(lane("base", { "test:vitest|a.test.ts|x": "failed" }), lane("p1", { "test:vitest|a.test.ts|x": "failed" }), untouched);
  assert.deepEqual(result.regressions, []);
  assert.equal(result.failingOnBoth, 1);
});

test("a check passing on base and failing with the patches regresses", () => {
  const result = compareLane(lane("base", { "test:vitest|a.test.ts|x": "passed" }), lane("p1", { "test:vitest|a.test.ts|x": "failed" }), untouched);
  assert.equal(result.regressions.length, 1);
  assert.equal(result.regressions[0].file, "a.test.ts");
});

test("a new failing test counts only in a file the patches touch", () => {
  const tree = lane("p1", { "test:vitest|a.test.ts|new": "failed", "test:vitest|b.test.ts|other": "failed" });
  const result = compareLane(lane("base", {}), tree, { changedFiles: ["a.test.ts"], changedLines: {} });
  assert.deepEqual(result.regressions.map((r) => r.id), ["test:vitest|a.test.ts|new"]);
  assert.deepEqual(result.unverified.map((r) => r.id), ["test:vitest|b.test.ts|other"]);
});

test("a test that passed on base and did not run with the patches is a warning", () => {
  const result = compareLane(lane("base", { "test:vitest|a.test.ts|x": "passed" }), lane("p1", {}), untouched);
  assert.deepEqual(result.regressions, []);
  assert.equal(result.notRun.length, 1);
});

test("a new type error regresses even where base already has type errors", () => {
  const old = { check: "typecheck", file: "a.ts", line: 3, message: "TS2322: old" };
  const moved = { ...old, line: 9 };
  const fresh = { check: "typecheck", file: "b.ts", line: 1, message: "TS2345: new" };
  const result = compareLane(
    lane("base", { "typecheck:server": "failed" }, [old]),
    lane("p1", { "typecheck:server": "failed" }, [moved, fresh]),
    untouched,
  );
  assert.deepEqual(result.regressions.map((r) => r.message), ["TS2345: new"]);
});

test("a new policy finding counts on our lines or when the check was clean on base", () => {
  const base = lane("base", { "policy:a": "failed", "policy:b": "passed" }, []);
  const tree = lane("p1", { "policy:a": "failed", "policy:b": "failed" }, [
    { check: "policy:a", file: "x.ts", line: 5, message: "x.ts bad" },
    { check: "policy:a", file: "y.ts", line: 5, message: "y.ts bad" },
  ]);
  const result = compareLane(base, tree, { changedFiles: ["x.ts"], changedLines: { "x.ts": [5] } });
  assert.deepEqual(
    result.regressions.map((r) => r.id),
    ["policy:b", "policy:a|x.ts|x.ts bad"],
  );
});

test("each regression is attributed to the patch that introduced it", () => {
  const plan = {
    stack: "rob/patches",
    stackSha: "c3",
    baseRef: "v1.0.0",
    baseSha: "b0",
    trees: [
      { id: "base", kind: "base", sha: "b0" },
      { id: "p1", kind: "prefix", patchIndex: 1, sha: "c1", subject: "one", changedFiles: [], changedLines: {} },
      { id: "p2", kind: "prefix", patchIndex: 2, sha: "c2", subject: "two", changedFiles: [], changedLines: {} },
      { id: "p3", kind: "prefix", patchIndex: 3, sha: "c3", subject: "three", whole: true, changedFiles: [], changedLines: {} },
    ],
  };
  const ok = { "test:vitest|a.test.ts|x": "passed", "lane:server-1of8": "passed" };
  const broken = { "test:vitest|a.test.ts|x": "failed", "lane:server-1of8": "failed" };
  const report = compareStack({
    plan,
    lanes: ["server-1of8"],
    results: {
      base: { "server-1of8": lane("base", ok) },
      p1: { "server-1of8": lane("p1", ok) },
      p2: { "server-1of8": lane("p2", broken) },
      p3: { "server-1of8": lane("p3", broken) },
    },
  });
  assert.equal(report.ok, false);
  assert.deepEqual(report.culprits.map((c) => c.patchIndex), [2]);
  assert.deepEqual(report.trees.map((t) => t.status), ["pass", "regressed", "regressed"]);
  assert.equal(report.trees[2].introduced.length, 0);
  assert.match(renderSummary(report), /patch 2 `c2` two: 1/);
});

test("a missing lane result makes the gate incomplete, not green", () => {
  const plan = {
    stack: "s", stackSha: "c1", baseRef: "v1.0.0", baseSha: "b0",
    trees: [{ id: "base", kind: "base", sha: "b0" }, { id: "p1", kind: "prefix", patchIndex: 1, sha: "c1", subject: "one", whole: true, changedFiles: [], changedLines: {} }],
  };
  const report = compareStack({ plan, lanes: ["server-1of8"], results: { base: { "server-1of8": lane("base", {}) } } });
  assert.equal(report.ok, false);
  assert.equal(report.verdict, "incomplete");
  assert.deepEqual(report.incomplete, ["p1/server-1of8"]);
});

test("a module-boundary finding names a file without a line", () => {
  const [finding] = parsePolicyFindings("policy:module-boundaries", "- server/src/a.ts (routes): imports a feature internal: \"x\"");
  assert.equal(finding.file, "server/src/a.ts");
  assert.equal(finding.line, null);
  const base = lane("base", { "policy:module-boundaries": "failed" });
  const tree = lane("p1", { "policy:module-boundaries": "failed" }, [finding]);
  assert.equal(compareLane(base, tree, { changedFiles: ["server/src/a.ts"], changedLines: {} }).regressions.length, 1);
  assert.equal(compareLane(base, tree, untouched).regressions.length, 0);
});

test("parses tsc errors in plain and pretty formats", () => {
  const log = "server/src/a.ts(12,5): error TS2322: Type 'x' is not assignable.\n\u001b[96mui/src/b.tsx\u001b[0m:3:1 - error TS7006: Parameter 'p' implicitly has an 'any' type.\nnoise";
  assert.deepEqual(parseTscErrors(log), [
    { check: "typecheck", file: "server/src/a.ts", line: 12, message: "TS2322: Type 'x' is not assignable." },
    { check: "typecheck", file: "ui/src/b.tsx", line: 3, message: "TS7006: Parameter 'p' implicitly has an 'any' type." },
  ]);
});

test("policy finding identity drops the line number", () => {
  const [finding] = parsePolicyFindings("policy:x", "error: server/src/a.ts:42:7 imports ui internals");
  assert.equal(finding.file, "server/src/a.ts");
  assert.equal(finding.line, 42);
  assert.equal(finding.message, "error: server/src/a.ts imports ui internals");
});

test("parses profile records; a failure wins over a pass for the same test", () => {
  const text = [
    { framework: "vitest", kind: "test", file: "a.test.ts", name: "suite > x", status: "passed" },
    { framework: "vitest", kind: "test", file: "a.test.ts", name: "suite > x", status: "failed" },
    { framework: "vitest", kind: "test", file: "a.test.ts", name: "skipped", status: "skipped" },
    { framework: "node", kind: "file", file: "b.test.mjs", status: "passed" },
  ].map((record) => JSON.stringify(record)).join("\n");
  assert.deepEqual(parseProfile(text), {
    tests: { "vitest|a.test.ts|suite > x": "failed" },
    files: { "node|b.test.mjs": "passed" },
  });
});

test("parses the changed lines of a zero-context diff", () => {
  const diff = "diff --git a/x.ts b/x.ts\n--- a/x.ts\n+++ b/x.ts\n@@ -3,0 +4,2 @@\n+a\n+b\n@@ -10 +12 @@\n-c\n+d\n--- a/gone.ts\n+++ /dev/null\n@@ -1 +0,0 @@\n-x\n";
  assert.deepEqual(parseChangedLines(diff), { "x.ts": [4, 5, 12] });
});

// Reruns and bisect: base passes x; p1 fails x (and so the lane), p2 (whole) still fails x.
const rerunPlan = {
  stack: "s", stackSha: "c2", baseRef: "v1.0.0", baseSha: "b0",
  trees: [
    { id: "base", kind: "base", sha: "b0" },
    { id: "p1", kind: "prefix", patchIndex: 1, sha: "c1", subject: "one", changedFiles: [], changedLines: {} },
    { id: "p2", kind: "prefix", patchIndex: 2, sha: "c2", subject: "two", whole: true, changedFiles: [], changedLines: {} },
  ],
};
const okChecks = { "test:vitest|a.test.ts|x": "passed", "lane:server-1of8": "passed" };
const badChecks = { "test:vitest|a.test.ts|x": "failed", "lane:server-1of8": "failed" };
// The first pass runs base and the whole stack only.
const firstPass = {
  base: { "server-1of8": lane("base", okChecks) },
  p2: { "server-1of8": lane("p2", badChecks) },
};
const twoFails = { p2: { "server-1of8": [lane("p2", badChecks), lane("p2", badChecks)] } };

test("triage reruns each lane that fails on the whole stack, on the whole stack only", () => {
  const report = compareStack({ plan: rerunPlan, lanes: ["server-1of8"], results: firstPass, phase: "triage" });
  assert.deepEqual(report.toConfirm, [{ tree: "p2", sha: "c2", lane: "server-1of8" }]);
  assert.deepEqual(report.toBisect, []);
  assert.equal(report.confirmed, false);
});

test("a green whole stack needs no reruns and no prefix runs", () => {
  const results = { base: firstPass.base, p2: { "server-1of8": lane("p2", okChecks) } };
  const triage = compareStack({ plan: rerunPlan, lanes: ["server-1of8"], results, phase: "triage" });
  assert.deepEqual(triage.toConfirm, []);
  const report = compareStack({ plan: rerunPlan, lanes: ["server-1of8"], results, confirmations: {} });
  assert.equal(report.verdict, "pass");
  assert.deepEqual(report.trees.map((t) => t.status), ["not-run", "pass"]);
  assert.deepEqual(report.toBisect, []);
});

test("a confirmed regression is bisected over the earlier prefixes", () => {
  const report = compareStack({
    plan: rerunPlan, lanes: ["server-1of8"], results: firstPass, confirmations: twoFails, phase: "bisect",
  });
  assert.deepEqual(report.toBisect, [{ tree: "p1", sha: "c1", lane: "server-1of8" }]);
});

test("the first prefix that shows a confirmed regression is blamed", () => {
  const results = { ...firstPass, p1: { "server-1of8": lane("p1", badChecks) } };
  const report = compareStack({ plan: rerunPlan, lanes: ["server-1of8"], results, confirmations: twoFails });
  assert.equal(report.verdict, "regressed");
  assert.deepEqual(report.culprits.map((c) => c.patchIndex), [1]);
  // The lane exit code is explained by the failing test, so only the test counts.
  assert.deepEqual(report.trees[1].regressions.map((r) => r.confirm), ["confirmed"]);
});

test("a regression absent on the earlier prefix is blamed on the last patch", () => {
  const results = { ...firstPass, p1: { "server-1of8": lane("p1", okChecks) } };
  const report = compareStack({ plan: rerunPlan, lanes: ["server-1of8"], results, confirmations: twoFails });
  assert.deepEqual(report.culprits.map((c) => c.patchIndex), [2]);
  assert.deepEqual(report.trees.map((t) => t.status), ["pass", "regressed"]);
});

test("a missing bisect result leaves the regression unattributed and the summary names the unchecked patches", () => {
  const report = compareStack({ plan: rerunPlan, lanes: ["server-1of8"], results: firstPass, confirmations: twoFails });
  assert.equal(report.verdict, "regressed");
  assert.deepEqual(report.culprits, []);
  assert.deepEqual(report.unresolved.map((r) => [r.id, r.from, r.to, r.unchecked]), [["test:vitest|a.test.ts|x", 1, 2, [1]]]);
  assert.equal(report.trees[0].status, "not-run");
  assert.match(renderSummary(report), /Not narrowed to one patch.*\n- server-1of8: `test a.test.ts › x`.*introduced by one of patches 1–2; not checked: patches 1\n/);
});

test("a prefix failure that is gone on the whole stack is not blamed", () => {
  const y = "test:vitest|b.test.ts|y";
  const results = {
    base: { "server-1of8": lane("base", { ...okChecks, [y]: "passed" }) },
    p1: { "server-1of8": lane("p1", { ...badChecks, [y]: "failed" }) },
    p2: { "server-1of8": lane("p2", { ...badChecks, [y]: "passed" }) },
  };
  const report = compareStack({ plan: rerunPlan, lanes: ["server-1of8"], results, confirmations: twoFails });
  assert.deepEqual(report.trees[0].regressions.map((r) => r.id), ["test:vitest|a.test.ts|x"]);
});

test("a lane exit code is not blamed on a prefix where only a flaky test failed", () => {
  const flakyOnly = { "test:vitest|a.test.ts|x": "passed", "test:vitest|b.test.ts|y": "failed", "lane:server-1of8": "failed" };
  const results = { ...firstPass, p1: { "server-1of8": lane("p1", flakyOnly) } };
  const report = compareStack({ plan: rerunPlan, lanes: ["server-1of8"], results, confirmations: twoFails });
  assert.deepEqual(report.culprits.map((c) => c.patchIndex), [2]);
  assert.equal(report.trees[0].regressions.length, 0);
});

test("a failure that passes in a rerun is flaky and nothing is bisected", () => {
  const confirmations = { p2: { "server-1of8": [lane("p2", badChecks), lane("p2", okChecks)] } };
  const report = compareStack({ plan: rerunPlan, lanes: ["server-1of8"], results: firstPass, confirmations });
  assert.equal(report.ok, true);
  assert.deepEqual(report.toBisect, []);
  assert.deepEqual(report.trees.map((t) => t.status), ["not-run", "pass"]);
  assert.deepEqual(report.trees[1].flaky.map((r) => r.attempts), [["failed", "passed"], ["failed", "passed"]]);
  assert.match(renderSummary(report), /flaky, not counted: server-1of8: `test a.test.ts › x`.*reruns: failed, passed/);
});

test("a lane exit failure explained only by a different flaky test is flaky", () => {
  const otherFlaky = { "test:vitest|a.test.ts|x": "passed", "test:vitest|b.test.ts|y": "failed", "lane:server-1of8": "failed" };
  const report = compareStack({
    plan: rerunPlan, lanes: ["server-1of8"], results: firstPass,
    confirmations: { p2: { "server-1of8": [lane("p2", otherFlaky), lane("p2", otherFlaky)] } },
  });
  assert.equal(report.ok, true);
});

test("a lane that crashes in every rerun with no test to blame is a regression", () => {
  const crashChecks = { "lane:server-1of8": "failed" };
  const results = { base: firstPass.base, p1: { "server-1of8": lane("p1", crashChecks) }, p2: { "server-1of8": lane("p2", crashChecks) } };
  const report = compareStack({
    plan: rerunPlan, lanes: ["server-1of8"], results,
    confirmations: { p2: { "server-1of8": [lane("p2", crashChecks), lane("p2", crashChecks)] } },
  });
  assert.equal(report.verdict, "regressed");
  assert.deepEqual(report.culprits.map((c) => c.patchIndex), [1]);
});

// A lane exit code counts on its own only when every run failed for the same
// reason (MAC-1783): a test that failed once and a rerun that stalled in
// another file are two flukes, not one regression.
const stalledIn = (tree, file, checks = { "lane:server-1of8": "failed" }) => ({ ...lane(tree, checks), stalled: [file] });

test("a lane exit failure is not confirmed by reruns that fail for another reason", () => {
  const y = "test:vitest|b.test.ts|y";
  const results = {
    base: { "server-1of8": lane("base", { ...okChecks, [y]: "passed" }) },
    p2: { "server-1of8": lane("p2", { ...okChecks, [y]: "failed", "lane:server-1of8": "failed" }) },
  };
  const rerun = { ...okChecks, [y]: "passed", "lane:server-1of8": "failed" };
  const report = compareStack({
    plan: rerunPlan, lanes: ["server-1of8"], results,
    confirmations: { p2: { "server-1of8": [stalledIn("p2", "slow.test.ts", rerun), stalledIn("p2", "slow.test.ts", rerun)] } },
  });
  assert.equal(report.ok, true);
  assert.deepEqual(report.toBisect, []);
  const exit = report.trees[1].flaky.find((r) => r.id === "lane:server-1of8");
  assert.deepEqual(exit.causes, ["failed b.test.ts › y", "stalled in slow.test.ts", "stalled in slow.test.ts"]);
  assert.match(renderSummary(report), /flaky, not counted: server-1of8: `lane:server-1of8`.*causes: failed b\.test\.ts › y; stalled in slow\.test\.ts/);
});

test("a lane that stalls in the same file in every run is a regression", () => {
  const results = { base: firstPass.base, p1: { "server-1of8": lane("p1", okChecks) }, p2: { "server-1of8": stalledIn("p2", "slow.test.ts") } };
  const report = compareStack({
    plan: rerunPlan, lanes: ["server-1of8"], results,
    confirmations: { p2: { "server-1of8": [stalledIn("p2", "slow.test.ts"), stalledIn("p2", "slow.test.ts")] } },
  });
  assert.equal(report.verdict, "regressed");
  assert.deepEqual(report.culprits.map((c) => c.patchIndex), [2]);
});

test("a lane that stalls in another file in a rerun is flaky", () => {
  const results = { base: firstPass.base, p2: { "server-1of8": stalledIn("p2", "slow.test.ts") } };
  const report = compareStack({
    plan: rerunPlan, lanes: ["server-1of8"], results,
    confirmations: { p2: { "server-1of8": [stalledIn("p2", "slow.test.ts"), stalledIn("p2", "other.test.ts")] } },
  });
  assert.equal(report.ok, true);
});

// A patch that changes only test files the lane does not run cannot change
// what the lane does. If the tree before it passed the lane with the same
// files, a lane failure that first shows on it is not its fault (MAC-1783).
const lanePlan = (patchFiles) => ({
  ...rerunPlan,
  trees: rerunPlan.trees.map((tree) =>
    tree.id === "p2" ? { ...tree, patchFiles } : tree.id === "p1" ? { ...tree, label: "base + patches 1..1" } : tree,
  ),
});
const ran = { "file:vitest|a.test.ts": "passed" };
const laneStall = () => {
  const stalled = { ...ran, "lane:server-1of8": "failed" };
  return {
    results: {
      base: { "server-1of8": lane("base", { ...okChecks, ...ran }) },
      p1: { "server-1of8": lane("p1", { ...okChecks, ...ran }) },
      p2: { "server-1of8": stalledIn("p2", "a.test.ts", stalled) },
    },
    confirmations: { p2: { "server-1of8": [stalledIn("p2", "a.test.ts", stalled), stalledIn("p2", "a.test.ts", stalled)] } },
  };
};

test("a lane failure is not blamed on a patch that changes only test files the lane does not run", () => {
  const report = compareStack({ plan: lanePlan(["other.test.ts"]), lanes: ["server-1of8"], ...laneStall() });
  assert.equal(report.ok, true);
  assert.deepEqual(report.culprits, []);
  assert.deepEqual(report.trees.map((t) => t.status), ["pass", "pass"]);
  const exit = report.trees[1].flaky.find((r) => r.id === "lane:server-1of8");
  assert.match(exit.reason, /patch 2 changes no file .* patches 1\.\.1 passed/);
});

test("a lane failure is still blamed on a patch that changes a file the lane runs or may import", () => {
  for (const patchFiles of [["a.test.ts"], ["src/a.ts"], ["other.test.ts", "src/a.ts"]]) {
    const report = compareStack({ plan: lanePlan(patchFiles), lanes: ["server-1of8"], ...laneStall() });
    assert.deepEqual(report.culprits.map((c) => c.patchIndex), [2], patchFiles.join(","));
  }
});

test("a lane failure is still blamed when the tree before ran other files in the lane", () => {
  const { results, confirmations } = laneStall();
  results.p1 = { "server-1of8": lane("p1", { ...okChecks, ...ran, "file:vitest|moved.test.ts": "passed" }) };
  const report = compareStack({ plan: lanePlan(["other.test.ts"]), lanes: ["server-1of8"], results, confirmations });
  assert.deepEqual(report.culprits.map((c) => c.patchIndex), [2]);
});

test("a stall that stopped the run early is not blamed on a patch that only edits a test file the lane does not run", () => {
  const { results, confirmations } = laneStall();
  const before = { ...okChecks, ...ran, "file:vitest|later.test.ts": "passed" };
  results.p1 = { "server-1of8": lane("p1", before) };
  const plan = (moved) => ({
    ...lanePlan(["other.test.ts"]),
    trees: lanePlan(["other.test.ts"]).trees.map((tree) => (tree.id === "p2" ? { ...tree, patchMovedFiles: moved } : tree)),
  });
  assert.equal(compareStack({ plan: plan([]), lanes: ["server-1of8"], results, confirmations }).ok, true);
  // A new or removed test file can move other files to this shard.
  const moved = compareStack({ plan: plan(["other.test.ts"]), lanes: ["server-1of8"], results, confirmations });
  assert.deepEqual(moved.culprits.map((c) => c.patchIndex), [2]);
});

test("parses upstream's stalled-file annotations", () => {
  const log = [
    "::error file=server/src/a%2Cb.test.ts,title=Test file stopped making progress::server/src/a,b.test.ts made no progress for 8.1 min",
    "::error::something else",
    "\x1b[31m::error file=server/c.test.ts,title=Test file stopped making progress::c\x1b[39m",
    "::error file=server/c.test.ts,title=Test file stopped making progress::again",
  ].join("\n");
  assert.deepEqual(parseStalledFiles(log), ["server/c.test.ts", "server/src/a,b.test.ts"]);
});

test("missing reruns keep the regression and make the gate incomplete", () => {
  const report = compareStack({ plan: rerunPlan, lanes: ["server-1of8"], results: firstPass, confirmations: {}, phase: "bisect" });
  assert.equal(report.ok, false);
  assert.ok(report.incomplete.includes("confirm/p2/server-1of8"));
  assert.equal(report.trees[1].regressions.length, 1);
  assert.equal(report.toBisect.length, 1);
});

// Upstream shards suites by test file. A patch that adds a test file moves
// other files to another shard, so tests are compared across all shards.
const shardLane = (name, tree, checks) => ({ ...lane(tree, checks), lane: name });
const shardPlan = rerunPlan;
const shards = ["server-1of2", "server-2of2", "chat"];
const x = "test:vitest|a.test.ts|x";

test("a test that moved to another shard is compared with its base result", () => {
  const results = {
    base: {
      "server-1of2": shardLane("server-1of2", "base", { [x]: "passed", "lane:server-1of2": "passed" }),
      "server-2of2": shardLane("server-2of2", "base", { "lane:server-2of2": "passed" }),
      chat: shardLane("chat", "base", { "lane:chat": "passed" }),
    },
    p2: {
      "server-1of2": shardLane("server-1of2", "p2", { "lane:server-1of2": "passed" }),
      "server-2of2": shardLane("server-2of2", "p2", { [x]: "failed", "lane:server-2of2": "failed" }),
      chat: shardLane("chat", "p2", { "lane:chat": "passed" }),
    },
  };
  const report = compareStack({ plan: shardPlan, lanes: shards, results, phase: "triage" });
  const tip = report.trees.at(-1);
  assert.deepEqual(tip.regressions.map((r) => [r.lane, r.id]), [["server-2of2", x]]);
  assert.deepEqual(tip.unverified, []);
  assert.deepEqual(tip.notRun, []);
  // The rerun goes to the shard where it failed.
  assert.deepEqual(report.toConfirm.map((t) => t.lane), ["server-2of2"]);
});

test("bisect runs only the regressed shard, with the whole stack's files, and finds a test that moved shards", () => {
  const results = {
    base: {
      "server-1of2": shardLane("server-1of2", "base", { [x]: "passed", "lane:server-1of2": "passed" }),
      "server-2of2": shardLane("server-2of2", "base", { "lane:server-2of2": "passed" }),
      chat: shardLane("chat", "base", { "lane:chat": "passed" }),
    },
    // Patch 2 adds a test file, and the test moves to shard 2.
    p2: {
      "server-1of2": shardLane("server-1of2", "p2", { "lane:server-1of2": "passed" }),
      "server-2of2": shardLane("server-2of2", "p2", { [x]: "failed", "lane:server-2of2": "failed" }),
      chat: shardLane("chat", "p2", { "lane:chat": "passed" }),
    },
  };
  const bad2 = results.p2["server-2of2"];
  const confirmations = { p2: { "server-2of2": [bad2, bad2] } };
  const partitionLanes = ["server-1of2", "server-2of2"];
  const bisect = compareStack({ plan: shardPlan, lanes: shards, partitionLanes, results, confirmations, phase: "bisect" });
  assert.deepEqual(bisect.toBisect, [{ tree: "p1", sha: "c1", lane: "server-2of2", filesFrom: "p2" }]);
  // On p1 the stack's shard-2 files include the test, which already fails.
  results.p1 = { "server-2of2": shardLane("server-2of2", "p1", { [x]: "failed", "lane:server-2of2": "failed" }) };
  const report = compareStack({ plan: shardPlan, lanes: shards, partitionLanes, results, confirmations });
  assert.equal(report.verdict, "regressed");
  assert.deepEqual(report.culprits.map((c) => [c.patchIndex, c.introduced]), [[1, 1]]);
  assert.deepEqual(report.trees[0].regressions.map((r) => [r.lane, r.id]), [["server-2of2", x]]);
  assert.deepEqual(report.unresolved, []);
});

test("bisect names patch 103 of 107 in a few rounds of a few jobs, within the workflow's rounds", () => {
  const count = 107;
  const culprit = 103;
  const trees = [{ id: "base", kind: "base", sha: "b0" }];
  for (let i = 1; i <= count; i += 1) {
    trees.push({ id: `p${i}`, kind: "prefix", patchIndex: i, sha: `c${i}`, subject: `patch ${i}`, changedFiles: [], changedLines: {} });
  }
  trees.at(-1).whole = true;
  const plan = { ...rerunPlan, stackSha: `c${count}`, trees };
  const laneIds = Array.from({ length: 8 }, (_, i) => `server-${i + 1}of8`);
  const ok = (name, tree) => shardLane(name, tree, { [`lane:${name}`]: "passed" });
  const results = { base: {}, [`p${count}`]: {} };
  for (const name of laneIds) {
    results.base[name] = ok(name, "base");
    results[`p${count}`][name] = ok(name, `p${count}`);
  }
  results.base["server-3of8"].checks[x] = "passed";
  const bad = (tree) => shardLane("server-7of8", tree, { [x]: "failed", "lane:server-7of8": "failed" });
  results[`p${count}`]["server-7of8"] = bad(`p${count}`);
  const confirmations = { [`p${count}`]: { "server-7of8": [bad(`p${count}`), bad(`p${count}`)] } };
  const args = { plan, lanes: laneIds, partitionLanes: laneIds, results, confirmations };
  let rounds = 0;
  let jobs = 0;
  for (;;) {
    const { toBisect } = compareStack({ ...args, phase: "bisect" });
    if (toBisect.length === 0) break;
    rounds += 1;
    jobs += toBisect.length;
    assert.ok(toBisect.length <= BISECT_PROBES);
    for (const job of toBisect) {
      assert.equal(job.lane, "server-7of8");
      const index = Number(job.tree.slice(1));
      results[job.tree] = { [job.lane]: index >= culprit ? bad(job.tree) : ok(job.lane, job.tree) };
    }
  }
  assert.ok(rounds <= BISECT_ROUNDS, `${rounds} rounds`);
  assert.ok(jobs <= 20, `${jobs} jobs`);
  const report = compareStack(args);
  assert.deepEqual(report.culprits.map((c) => c.patchIndex), [culprit]);
  assert.deepEqual(report.unresolved, []);
});

test("the summary names the range a bisect left unchecked when its rounds ran out", () => {
  const trees = [{ id: "base", kind: "base", sha: "b0" }];
  for (let i = 1; i <= 50; i += 1) trees.push({ id: `p${i}`, kind: "prefix", patchIndex: i, sha: `c${i}`, subject: `${i}`, changedFiles: [], changedLines: {} });
  trees.at(-1).whole = true;
  const plan = { ...rerunPlan, stackSha: "c50", trees };
  const results = { base: firstPass.base, p50: { "server-1of8": lane("p50", badChecks) } };
  // One round: patch 20 shows the regression, patch 10 does not.
  results.p10 = { "server-1of8": lane("p10", okChecks) };
  results.p20 = { "server-1of8": lane("p20", badChecks) };
  const report = compareStack({ plan, lanes: ["server-1of8"], results, confirmations: { p50: { "server-1of8": [lane("p50", badChecks), lane("p50", badChecks)] } } });
  assert.deepEqual(report.unresolved.map((r) => [r.from, r.to, r.unchecked.length]), [[11, 20, 9]]);
  assert.match(renderSummary(report), /introduced by one of patches 11–20; not checked: patches 11–19\n/);
});

// A patch that adds a test file moves other files between shards, so a
// load-sensitive upstream test can get new neighbours and fail. The gate then
// runs that lane on base with the stack's file list (MAC-1403).
const partitionPlan = {
  ...rerunPlan,
  trees: rerunPlan.trees.map((t) => (t.whole ? { ...t, changedFiles: ["server/src/new.test.ts"] } : t)),
};
const y = "test:vitest|server/src/stall.test.ts|cpu block";
const files = (...names) => Object.fromEntries(names.map((name) => [`file:vitest|${name}`, "passed"]));
const baseShard = shardLane("server-1of2", "base", { ...files("server/src/stall.test.ts"), [y]: "passed", "lane:server-1of2": "passed" });
const stackChecks = { ...files("server/src/stall.test.ts", "server/src/heavy.test.ts"), [y]: "failed", "lane:server-1of2": "failed" };
const stackShard = (tree = "p2") => shardLane("server-1of2", tree, stackChecks);
const partitionResults = { base: { "server-1of2": baseShard }, p2: { "server-1of2": stackShard() } };
const partitionLanes = ["server-1of2"];
const onBase = (state) => shardLane("server-1of2", "base", { [y]: state, "lane:server-1of2": state });

test("triage reruns a lane on base with the stack's files when its file list moved", () => {
  const report = compareStack({ plan: partitionPlan, lanes: partitionLanes, partitionLanes, results: partitionResults, phase: "triage" });
  assert.deepEqual(report.toConfirm, [
    { tree: "p2", sha: "c2", lane: "server-1of2" },
    { tree: "base", sha: "b0", lane: "server-1of2", filesFrom: "p2" },
  ]);
});

test("no base rerun when the lane ran the same files, or the patches touch the failing file", () => {
  const same = { base: { "server-1of2": shardLane("server-1of2", "base", { ...stackChecks, [y]: "passed", "lane:server-1of2": "passed" }) }, p2: partitionResults.p2 };
  const sameFiles = compareStack({ plan: partitionPlan, lanes: partitionLanes, partitionLanes, results: same, phase: "triage" });
  assert.deepEqual(sameFiles.toConfirm.map((t) => t.tree), ["p2"]);
  const touchedPlan = {
    ...rerunPlan,
    trees: rerunPlan.trees.map((t) => (t.whole ? { ...t, changedFiles: ["server/src/stall.test.ts"] } : t)),
  };
  const touched = compareStack({ plan: touchedPlan, lanes: partitionLanes, partitionLanes, results: partitionResults, phase: "triage" });
  assert.deepEqual(touched.toConfirm.map((t) => t.tree), ["p2"]);
  const notSelectable = compareStack({ plan: partitionPlan, lanes: partitionLanes, results: partitionResults, phase: "triage" });
  assert.deepEqual(notSelectable.toConfirm.map((t) => t.tree), ["p2"]);
});

test("a test that also fails on base with the stack's files is not counted", () => {
  const confirmations = {
    p2: { "server-1of2": [stackShard(), stackShard()] },
    base: { "server-1of2": [onBase("passed"), onBase("failed")] },
  };
  const bisect = compareStack({ plan: partitionPlan, lanes: partitionLanes, partitionLanes, results: partitionResults, confirmations, phase: "bisect" });
  assert.deepEqual(bisect.toBisect, []);
  const report = compareStack({ plan: partitionPlan, lanes: partitionLanes, partitionLanes, results: partitionResults, confirmations });
  assert.equal(report.verdict, "pass");
  assert.deepEqual(report.trees.at(-1).partition.map((r) => [r.id, r.baseAttempts]), [[y, ["passed", "failed"]]]);
  assert.match(renderSummary(report), /fails on base too with the same shard files, not counted: server-1of2: `test server\/src\/stall.test.ts › cpu block`.*base reruns: passed, failed/);
});

test("a test that passes on base with the stack's files is still a regression", () => {
  const confirmations = {
    p2: { "server-1of2": [stackShard(), stackShard()] },
    base: { "server-1of2": [onBase("passed"), onBase("passed")] },
  };
  const results = { ...partitionResults, p1: { "server-1of2": stackShard("p1") } };
  const report = compareStack({ plan: partitionPlan, lanes: partitionLanes, partitionLanes, results, confirmations });
  assert.equal(report.verdict, "regressed");
  assert.deepEqual(report.culprits.map((c) => c.patchIndex), [1]);
});

test("missing base reruns with the stack's files keep the regression and make the gate incomplete", () => {
  const confirmations = { p2: { "server-1of2": [stackShard(), stackShard()] } };
  const report = compareStack({ plan: partitionPlan, lanes: partitionLanes, partitionLanes, results: partitionResults, confirmations, phase: "bisect" });
  assert.ok(report.incomplete.includes("confirm/base/server-1of2"));
  assert.equal(report.trees.at(-1).regressions.length, 1);
});

test("the base rerun selects the stack lane's files that exist on base, as one shard", () => {
  const source = { tree: "p2", checks: { ...files("server/src/a.test.ts", "server/src/new.test.ts"), "test:vitest|server/src/a.test.ts|x": "passed", "lane:server-2of8": "passed" } };
  const { manifest, dropped } = selectionManifest(
    { selection: { group: "general-server-without-chat", project: "@paperclipai/server" } },
    source,
    { head: "a".repeat(40), exists: (file) => file !== "server/src/new.test.ts" },
  );
  assert.deepEqual(manifest, {
    version: 1,
    head: "a".repeat(40),
    lanes: { "general-server-without-chat": { shards: [{ "@paperclipai/server": ["server/src/a.test.ts"] }] } },
  });
  assert.deepEqual(dropped, ["server/src/new.test.ts"]);
});

test("a probe of a lane that stalled also runs the file it stalled in", () => {
  const source = { tree: "p2", checks: { ...files("server/src/a.test.ts"), "lane:server-2of8": "failed" }, stalled: ["server/src/slow.test.ts"] };
  const { manifest } = selectionManifest(
    { selection: { group: "general-server-without-chat", project: "@paperclipai/server" } },
    source,
    { head: "a".repeat(40), exists: () => true },
  );
  assert.deepEqual(manifest.lanes["general-server-without-chat"].shards[0]["@paperclipai/server"], ["server/src/a.test.ts", "server/src/slow.test.ts"]);
});

test("the base rerun runs the stack lane's files in the order the stack started them", () => {
  const source = {
    tree: "p2",
    checks: { ...files("server/src/a.test.ts", "server/src/b.test.ts", "server/src/new.test.ts", "server/src/c.test.ts") },
    fileOrder: ["server/src/c.test.ts", "server/src/new.test.ts", "server/src/a.test.ts"],
  };
  const { order } = selectionManifest(
    { selection: { group: "general-server-without-chat", project: "@paperclipai/server" } },
    source,
    { head: "a".repeat(40), exists: (file) => file !== "server/src/new.test.ts" },
  );
  // b ran on the stack but has no start time: it goes last.
  assert.deepEqual(order, ["server/src/c.test.ts", "server/src/a.test.ts", "server/src/b.test.ts"]);
});

test("a stack lane result without a file order gives the base rerun no order", () => {
  const source = { tree: "p2", checks: files("server/src/a.test.ts") };
  const { order } = selectionManifest(
    { selection: { group: "g", project: "@paperclipai/server" } },
    source,
    { head: "a".repeat(40), exists: () => true },
  );
  assert.equal(order, null);
});

test("the file order is the vitest files by their first start time", () => {
  const text = [
    { framework: "vitest", kind: "file", file: "b.test.ts", start: 30, status: "passed" },
    { framework: "vitest", kind: "test", file: "a.test.ts", name: "x", start: 25, status: "passed" },
    { framework: "vitest", kind: "file", file: "a.test.ts", start: 20, status: "failed" },
    { framework: "vitest", kind: "file", file: "c.test.ts", start: 10, status: "skipped" },
    { framework: "node", kind: "file", file: "d.test.mjs", start: 1, status: "passed" },
    { framework: "vitest", kind: "file", file: "e.test.ts", status: "passed" },
  ].map((record) => JSON.stringify(record)).join("\n");
  assert.deepEqual(parseFileOrder([text]), ["c.test.ts", "a.test.ts", "b.test.ts"]);
});

test("the preload orders vitest specifications by the stack's order and keeps the rest in place, last", () => {
  const spec = (file) => ({ moduleId: `/repo/${file}` });
  const specs = ["a.test.ts", "x.test.ts", "b.test.ts", "c.test.ts", "y.test.ts"].map(spec);
  const ordered = orderSpecs(specs, ["c.test.ts", "a.test.ts", "b.test.ts"], "/repo");
  assert.deepEqual(ordered.map((s) => s.moduleId), ["/repo/c.test.ts", "/repo/a.test.ts", "/repo/b.test.ts", "/repo/x.test.ts", "/repo/y.test.ts"]);
});

// plan.mjs on a scratch repo: tag v1.0.0, upstream master two commits past
// it, and a port branch with one patch on master.
const planScript = path.join(path.dirname(fileURLToPath(import.meta.url)), "plan.mjs");

function portRepo() {
  const dir = mkdtempSync(path.join(tmpdir(), "patch-gate-plan-"));
  const git = (...args) => {
    const run = spawnSync("git", args, { cwd: dir, encoding: "utf8" });
    assert.equal(run.status, 0, run.stderr);
    return run.stdout.trim();
  };
  git("init", "-q", "-b", "master");
  git("config", "user.email", "gate@example.invalid");
  git("config", "user.name", "gate");
  const commit = (file, message) => {
    writeFileSync(path.join(dir, file), `${message}\n`);
    git("add", file);
    git("commit", "-q", "-m", message);
    return git("rev-parse", "HEAD");
  };
  commit("a.ts", "release");
  git("tag", "v1.0.0");
  commit("b.ts", "upstream 1");
  const master = commit("c.ts", "upstream 2");
  git("checkout", "-q", "-b", "port");
  const patch = commit("d.ts", "the patch");
  return { dir, master, patch };
}

function runPlan(dir, ...args) {
  const out = path.join(dir, "plan.json");
  const run = spawnSync("node", [planScript, "plan", "--stack", "HEAD", "--out", out, ...args], {
    cwd: dir, encoding: "utf8", env: { ...process.env, GITHUB_OUTPUT: "" }, timeout: 30_000,
  });
  return { ...run, plan: run.status === 0 ? JSON.parse(readFileSync(out, "utf8")) : undefined };
}

test("an upstream port with an empty base is based on its merge-base with upstream master", (t) => {
  const repo = portRepo();
  t.after(() => rmSync(repo.dir, { recursive: true, force: true }));
  const run = runPlan(repo.dir, "--upstream-port", "--upstream", "master");
  assert.equal(run.status, 0, run.stderr);
  assert.equal(run.plan.baseSha, repo.master);
  assert.deepEqual(run.plan.trees.map((tree) => tree.sha), [repo.master, repo.patch]);
});

test("an upstream port with an empty base and no upstream master fails at once", (t) => {
  const repo = portRepo();
  t.after(() => rmSync(repo.dir, { recursive: true, force: true }));
  for (const args of [["--upstream-port"], ["--upstream-port", "--upstream", "no-such-ref"]]) {
    const run = runPlan(repo.dir, ...args);
    assert.notEqual(run.status, 0);
    assert.match(run.stderr, /upstream port.*base/i);
  }
});

test("a stack with an empty base and no upstream port is still based on the newest stable tag", (t) => {
  const repo = portRepo();
  t.after(() => rmSync(repo.dir, { recursive: true, force: true }));
  const run = runPlan(repo.dir);
  assert.equal(run.status, 0, run.stderr);
  assert.equal(run.plan.baseRef, "v1.0.0");
  assert.equal(run.plan.trees.length, 4);
  assert.deepEqual(run.plan.trees.map((tree) => tree.patchFiles), [[], ["b.ts"], ["c.ts"], ["d.ts"]]);
  assert.deepEqual(run.plan.trees.map((tree) => tree.patchMovedFiles), [[], ["b.ts"], ["c.ts"], ["d.ts"]]);
});

// Base results from one Node version must not stand in for another: a runner
// image with a newer Node 24 failed an upstream test on every patched tree
// while the cached base, run on the older Node, passed (MAC-1544).
test("the plan pins the Node version that ran it and keys the base cache on it", (t) => {
  const repo = portRepo();
  t.after(() => rmSync(repo.dir, { recursive: true, force: true }));
  const run = runPlan(repo.dir);
  assert.equal(run.status, 0, run.stderr);
  assert.equal(run.plan.nodeVersion, process.versions.node);
  assert.match(run.plan.cacheKey, new RegExp(`-node${process.versions.node.replaceAll(".", "\\.")}-`));
  assert.match(run.stdout, new RegExp(`^node_version=${process.versions.node.replaceAll(".", "\\.")}$`, "m"));
});

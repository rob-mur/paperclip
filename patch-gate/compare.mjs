#!/usr/bin/env node
// Reads every lane result and writes the gate report.
//
// Usage: node compare.mjs --plan plan.json --results <dir> [--results <dir>]
//          --out patch-gate-report.json [--base-from-cache]
//          [--triage | --bisect --round <n> --confirm <dir> | --confirm <dir>]
// Each results dir holds one sub-directory per lane artifact with a result.json.
//
// --triage: writes `confirm_matrix` and `confirm_jobs` (the lanes to rerun on
//   the whole stack) to $GITHUB_OUTPUT. Always exits 0.
// --bisect --round <n> --confirm <dir>: judges the reruns, then writes
//   `bisect_matrix` and `bisect_jobs`: the probes of bisect round <n>, from
//   the results of the rounds before (in the --results dirs). Always exits 0.
// --confirm <dir> alone: the final verdict. A candidate that does not fail
//   again in every rerun is flaky and does not count. Exits 1 when a patch
//   regresses a check or a lane result is missing.

import { appendFileSync, existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";
import { CONFIRM_ATTEMPTS, CONFIRM_MAX_JOBS, compareStack, renderSummary } from "./compare-lib.mjs";
import { LANES, SKIPPED } from "./lanes.mjs";

const { values } = parseArgs({
  options: {
    plan: { type: "string" },
    results: { type: "string", multiple: true },
    out: { type: "string" },
    "base-from-cache": { type: "boolean", default: false },
    triage: { type: "boolean", default: false },
    bisect: { type: "boolean", default: false },
    confirm: { type: "string" },
    round: { type: "string", default: "1" },
  },
});
if (!values.plan || !values.results || !values.out) throw new Error("compare needs --plan, --results and --out");
if (values.triage && (values.confirm || values.bisect)) throw new Error("--triage excludes --confirm and --bisect");
const phase = values.triage ? "triage" : values.bisect ? "bisect" : "final";

const plan = JSON.parse(readFileSync(values.plan, "utf8"));

function* laneResults(dir) {
  if (!existsSync(dir)) return;
  for (const entry of readdirSync(dir)) {
    const file = path.join(dir, entry, "result.json");
    if (!existsSync(file)) continue;
    const result = JSON.parse(readFileSync(file, "utf8"));
    if (result.schema !== "patch-gate.lane@1") throw new Error(`${file}: unknown schema ${result.schema}`);
    const tree = plan.trees.find((candidate) => candidate.sha === result.treeSha);
    if (tree) yield [tree, result];
  }
}

const results = {};
for (const dir of values.results) {
  for (const [tree, result] of laneResults(dir)) (results[tree.id] ??= {})[result.lane] = result;
}
let confirmations = null;
if (values.confirm) {
  confirmations = {};
  for (const [tree, result] of laneResults(values.confirm)) ((confirmations[tree.id] ??= {})[result.lane] ??= []).push(result);
}

const report = compareStack({
  plan,
  results,
  lanes: LANES.map((lane) => lane.id),
  partitionLanes: LANES.filter((lane) => lane.selection).map((lane) => lane.id),
  baseFromCache: values["base-from-cache"],
  confirmations,
  phase,
});
report.skipped = SKIPPED;
const server = process.env.GITHUB_SERVER_URL;
if (server && process.env.GITHUB_REPOSITORY && process.env.GITHUB_RUN_ID) {
  report.runUrl = `${server}/${process.env.GITHUB_REPOSITORY}/actions/runs/${process.env.GITHUB_RUN_ID}`;
}
writeFileSync(values.out, `${JSON.stringify(report, null, 2)}\n`);

// files_from names the lane artifact whose files a base rerun selects.
function laneJob(target, name) {
  const lane = LANES.find((entry) => entry.id === target.lane);
  const filesFrom = target.filesFrom ? `lane-${target.filesFrom}-${lane.id}` : "";
  return {
    tree: target.tree,
    sha: target.sha,
    lane: lane.id,
    history: lane.fullHistory ? 0 : 1,
    rust: Boolean(lane.rust),
    name,
    files_from: filesFrom,
  };
}

// Jobs over the matrix limit are dropped; their results are then missing and
// the verdict is incomplete, never green.
function writeMatrix(prefix, include) {
  const kept = include.slice(0, CONFIRM_MAX_JOBS);
  if (process.env.GITHUB_OUTPUT) {
    appendFileSync(process.env.GITHUB_OUTPUT, `${prefix}_matrix=${JSON.stringify({ include: kept })}\n`);
    appendFileSync(process.env.GITHUB_OUTPUT, `${prefix}_jobs=${kept.length}\n`);
  }
  if (kept.length < include.length) console.log(`::warning title=Patch gate::${include.length - kept.length} ${prefix} jobs over the matrix limit were dropped`);
  return kept;
}

if (values.triage) {
  const include = report.toConfirm.flatMap((target) =>
    Array.from({ length: CONFIRM_ATTEMPTS }, (_, i) => laneJob(target, `confirm-${target.tree}-${target.lane}-${i + 1}`)),
  );
  const kept = writeMatrix("confirm", include.slice(0, CONFIRM_MAX_JOBS - (CONFIRM_MAX_JOBS % CONFIRM_ATTEMPTS)));
  console.log(`patch-gate: ${report.toConfirm.length} lanes with a new failure on the whole stack; ${kept.length} rerun jobs`);
  for (const target of report.toConfirm) {
    console.log(`  rerun ${target.tree} / ${target.lane}${target.filesFrom ? ` with the files ${target.filesFrom} ran there` : ""}`);
  }
} else if (values.bisect) {
  // A probe that left no result is planned again in the next round, so each
  // round names its artifacts apart.
  const round = values.round;
  const kept = writeMatrix("bisect", report.toBisect.map((target) => laneJob(target, `lane-${target.tree}-${target.lane}-r${round}`)));
  const whole = report.trees.find((tree) => tree.whole);
  const dropped = (whole?.flaky ?? []).length;
  const partition = (whole?.partition ?? []).length;
  console.log(
    `patch-gate: ${dropped} flaky candidates and ${partition} failing on base with the same shard files dropped; ` +
      `bisect round ${round}: ${report.unresolved.length} regressions not narrowed to one patch, ${kept.length} probe jobs`,
  );
  for (const item of report.unresolved) console.log(`  ${item.lane} ${item.id}: patches ${item.from}..${item.to}`);
  for (const target of report.toBisect) {
    console.log(`  probe ${target.tree} / ${target.lane}${target.filesFrom ? ` with the files ${target.filesFrom} ran there` : ""}`);
  }
} else {
  const summary = renderSummary(report, { skipped: SKIPPED, runUrl: report.runUrl });
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, summary);
  console.log(summary);
  for (const culprit of report.culprits) {
    console.log(`::error title=Patch gate::patch ${culprit.patchIndex} (${culprit.sha.slice(0, 9)} ${culprit.subject}) introduced ${culprit.introduced} regression(s)`);
  }
  if (report.incomplete.length > 0) console.log(`::error title=Patch gate::missing lane results: ${report.incomplete.join(", ")}`);
  process.exitCode = report.ok ? 0 : 1;
}

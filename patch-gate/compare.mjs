#!/usr/bin/env node
// Reads every lane result and writes the gate report.
//
// Usage: node compare.mjs --plan plan.json --results <dir> [--results <dir>]
//          --out patch-gate-report.json [--base-from-cache]
//          [--triage | --confirm <dir>]
// Each results dir holds one sub-directory per lane artifact with a result.json.
//
// --triage: writes `confirm_matrix` (the lanes to rerun) to $GITHUB_OUTPUT and
//   always exits 0. The verdict comes from the run with --confirm.
// --confirm <dir>: the reruns. A candidate that does not fail again in every
//   rerun is flaky and does not count. Exits 1 when a patch regresses a check
//   or a lane result is missing.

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
    confirm: { type: "string" },
  },
});
if (!values.plan || !values.results || !values.out) throw new Error("compare needs --plan, --results and --out");
if (values.triage && values.confirm) throw new Error("--triage and --confirm exclude each other");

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
  baseFromCache: values["base-from-cache"],
  confirmations,
});
report.skipped = SKIPPED;
const server = process.env.GITHUB_SERVER_URL;
if (server && process.env.GITHUB_REPOSITORY && process.env.GITHUB_RUN_ID) {
  report.runUrl = `${server}/${process.env.GITHUB_REPOSITORY}/actions/runs/${process.env.GITHUB_RUN_ID}`;
}
writeFileSync(values.out, `${JSON.stringify(report, null, 2)}\n`);

if (values.triage) {
  const include = [];
  for (const target of report.toConfirm) {
    const lane = LANES.find((entry) => entry.id === target.lane);
    for (let attempt = 1; attempt <= CONFIRM_ATTEMPTS; attempt += 1) {
      include.push({
        tree: target.tree,
        sha: target.sha,
        lane: lane.id,
        history: lane.fullHistory ? 0 : 1,
        rust: Boolean(lane.rust),
        name: `confirm-${target.tree}-${lane.id}-${attempt}`,
      });
    }
  }
  // Lanes over the matrix limit are not rerun; the verdict marks them incomplete.
  const kept = include.slice(0, CONFIRM_MAX_JOBS - (CONFIRM_MAX_JOBS % CONFIRM_ATTEMPTS));
  if (process.env.GITHUB_OUTPUT) {
    appendFileSync(process.env.GITHUB_OUTPUT, `confirm_matrix=${JSON.stringify({ include: kept })}\n`);
    appendFileSync(process.env.GITHUB_OUTPUT, `confirm_jobs=${kept.length}\n`);
  }
  console.log(`patch-gate: ${report.toConfirm.length} lanes with a new failure; ${kept.length} rerun jobs`);
  for (const target of report.toConfirm) console.log(`  rerun ${target.tree} / ${target.lane}`);
  if (kept.length < include.length) console.log(`::warning title=Patch gate::${include.length - kept.length} rerun jobs over the matrix limit were dropped`);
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

#!/usr/bin/env node
// Reads every lane result and writes the gate report.
//
// Usage: node compare.mjs --plan plan.json --results <dir> [--results <dir>]
//          --out patch-gate-report.json [--base-from-cache]
// Each results dir holds one sub-directory per lane artifact with a result.json.
// Exits 1 when a patch regresses a check or a lane result is missing.

import { appendFileSync, existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";
import { compareStack, renderSummary } from "./compare-lib.mjs";
import { LANES, SKIPPED } from "./lanes.mjs";

const { values } = parseArgs({
  options: {
    plan: { type: "string" },
    results: { type: "string", multiple: true },
    out: { type: "string" },
    "base-from-cache": { type: "boolean", default: false },
  },
});
if (!values.plan || !values.results || !values.out) throw new Error("compare needs --plan, --results and --out");

const plan = JSON.parse(readFileSync(values.plan, "utf8"));
const results = {};
for (const dir of values.results) {
  if (!existsSync(dir)) continue;
  for (const entry of readdirSync(dir)) {
    const file = path.join(dir, entry, "result.json");
    if (!existsSync(file)) continue;
    const result = JSON.parse(readFileSync(file, "utf8"));
    if (result.schema !== "patch-gate.lane@1") throw new Error(`${file}: unknown schema ${result.schema}`);
    const tree = plan.trees.find((candidate) => candidate.sha === result.treeSha);
    if (!tree) continue;
    (results[tree.id] ??= {})[result.lane] = result;
  }
}

const report = compareStack({ plan, results, lanes: LANES.map((lane) => lane.id), baseFromCache: values["base-from-cache"] });
report.skipped = SKIPPED;
const server = process.env.GITHUB_SERVER_URL;
if (server && process.env.GITHUB_REPOSITORY && process.env.GITHUB_RUN_ID) {
  report.runUrl = `${server}/${process.env.GITHUB_REPOSITORY}/actions/runs/${process.env.GITHUB_RUN_ID}`;
}
writeFileSync(values.out, `${JSON.stringify(report, null, 2)}\n`);

const summary = renderSummary(report, { skipped: SKIPPED, runUrl: report.runUrl });
if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, summary);
console.log(summary);
for (const culprit of report.culprits) {
  console.log(`::error title=Patch gate::patch ${culprit.patchIndex} (${culprit.sha.slice(0, 9)} ${culprit.subject}) introduced ${culprit.introduced} regression(s)`);
}
if (report.incomplete.length > 0) console.log(`::error title=Patch gate::missing lane results: ${report.incomplete.join(", ")}`);
process.exitCode = report.ok ? 0 : 1;

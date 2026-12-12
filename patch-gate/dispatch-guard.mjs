#!/usr/bin/env node
// Fails a dispatched gate run when an older gate, release track or main track
// run is queued or in progress. Dispatch the gate again when that run ends.
//
// Usage: node dispatch-guard.mjs   (needs GITHUB_TOKEN, GITHUB_REPOSITORY, GITHUB_RUN_ID)

import { ACTIVE_STATUSES, blockingRuns } from "./dispatch-guard-lib.mjs";

const { GITHUB_TOKEN, GITHUB_REPOSITORY, GITHUB_RUN_ID, GITHUB_API_URL = "https://api.github.com" } = process.env;

async function runsWithStatus(status) {
  const url = `${GITHUB_API_URL}/repos/${GITHUB_REPOSITORY}/actions/runs?status=${status}&per_page=100`;
  const response = await fetch(url, { headers: { Authorization: `Bearer ${GITHUB_TOKEN}`, Accept: "application/vnd.github+json" } });
  if (!response.ok) throw new Error(`GET ${url}: ${response.status} ${await response.text()}`);
  return (await response.json()).workflow_runs;
}

const runs = (await Promise.all(ACTIVE_STATUSES.map(runsWithStatus))).flat();
const blocking = blockingRuns(runs, Number(GITHUB_RUN_ID));
if (blocking.length > 0) {
  console.log("::error::patch-gate: refused. Another run that uses the gate's lanes is queued or in progress.");
  for (const run of blocking) console.log(`  ${run.name} (${run.status}): ${run.html_url}`);
  console.log("Only one gate runs at a time, so CI for fork PRs keeps job slots. Dispatch again when it ends.");
  process.exit(1);
}
console.log("patch-gate: no other gate run is queued or in progress");

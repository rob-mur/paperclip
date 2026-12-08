#!/usr/bin/env node
// Copies this run's base lane results into the directory the base cache saves.
// Writes complete=true to $GITHUB_OUTPUT only when every lane has a result, so
// a partial base is never cached.
//
// Usage: node collect-base.mjs --plan plan.json --results <dir> --out <dir>

import { appendFileSync, cpSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import path from "node:path";
import { parseArgs } from "node:util";
import { LANES } from "./lanes.mjs";

const { values } = parseArgs({ options: { plan: { type: "string" }, results: { type: "string" }, out: { type: "string" } } });
const plan = JSON.parse(readFileSync(values.plan, "utf8"));
mkdirSync(values.out, { recursive: true });
const missing = [];
for (const lane of LANES) {
  const source = path.join(values.results, `lane-base-${lane.id}`);
  const file = path.join(source, "result.json");
  if (!existsSync(file) || JSON.parse(readFileSync(file, "utf8")).treeSha !== plan.baseSha) {
    missing.push(lane.id);
    continue;
  }
  cpSync(source, path.join(values.out, `lane-base-${lane.id}`), { recursive: true });
}
const complete = missing.length === 0;
if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `complete=${complete}\n`);
console.log(complete ? `patch-gate: all ${LANES.length} base lanes collected for the cache` : `patch-gate: not caching base, missing lanes: ${missing.join(", ")}`);

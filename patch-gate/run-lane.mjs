#!/usr/bin/env node
// Runs one gate lane on the tree checked out in the current directory and
// writes <out>/result.json. It always exits 0 when it could run the lane: the
// lane's own failure is data for the compare job, not a job failure.
//
// Usage: node run-lane.mjs --lane <id> --tree <id> --base-sha <sha> --tree-sha <sha> --out <dir>
//          [--files-from <result.json>]
//
// --files-from: run only the vitest files that another tree's result of this
// lane ran, as one shard, through upstream's test selection manifest. The
// gate uses it to rerun a sharded lane on base with the stack's files, in the
// order the stack started them (file-order-preload.mjs).

import { execFileSync, spawn } from "node:child_process";
import { createWriteStream, existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { parseArgs } from "node:util";
import { LANES, POLICY_CHECKS, selectionManifest } from "./lanes.mjs";
import { parseFileOrder, parsePolicyFindings, parseProfile, parseStalledFiles, parseTscErrors, stripAnsi } from "./parse.mjs";

export const RESULT_SCHEMA = "patch-gate.lane@1";

const { values } = parseArgs({
  options: {
    lane: { type: "string" },
    tree: { type: "string" },
    "base-sha": { type: "string" },
    "tree-sha": { type: "string" },
    out: { type: "string" },
    "files-from": { type: "string" },
  },
});
for (const name of ["lane", "tree", "base-sha", "tree-sha", "out"]) {
  if (!values[name]) throw new Error(`missing --${name}`);
}
const lane = LANES.find((entry) => entry.id === values.lane);
if (!lane) throw new Error(`unknown lane ${values.lane}`);

const out = path.resolve(values.out);
const profileDir = path.join(out, "profile");
mkdirSync(profileDir, { recursive: true });
const logFile = path.join(out, "lane.log");
const log = createWriteStream(logFile);

const env = {
  ...process.env,
  CI: "true",
  PAPERCLIP_CI_FULL: "1",
  PAPERCLIP_CI_PROFILE: "true",
  PAPERCLIP_CI_PROFILE_DIR: profileDir,
  PAPERCLIP_CI_PROFILE_JOB: `patch-gate ${lane.id}`,
  GATE_BASE_SHA: values["base-sha"],
  GATE_TREE_SHA: values["tree-sha"],
  CI_NODE_TEST: existsSync("scripts/ci-profile/node-test.mjs") ? "scripts/ci-profile/node-test.mjs" : "--test",
  // Upstream's stalled-file reporter stops a vitest run when a file makes no
  // progress for 8 minutes. native-codex-runner.integration.test.ts compiles
  // the Runner in its beforeAll (cargo timeout 600 s, hook timeout 660 s).
  // On the gate's hosted runners that build took 6 to 8.5 minutes, so the
  // reporter stopped runs the test itself would have let finish (MAC-1783).
  // Above the hook timeout, the test's own limits decide.
  PAPERCLIP_VITEST_FILE_STALL_MS: process.env.PAPERCLIP_VITEST_FILE_STALL_MS || String(12 * 60_000),
};

// Streams output to the job log and to lane.log, and returns it.
function run(command, args, title) {
  return new Promise((resolve) => {
    const started = Date.now();
    let output = "";
    const header = `\n::group::${title}\n`;
    process.stdout.write(header);
    log.write(`\n=== ${title}\n`);
    const child = spawn(command, args, { env, stdio: ["ignore", "pipe", "pipe"] });
    const onData = (chunk) => {
      const text = chunk.toString();
      output += text;
      process.stdout.write(text);
      log.write(text);
    };
    child.stdout.on("data", onData);
    child.stderr.on("data", onData);
    child.on("error", (error) => onData(`${error.message}\n`));
    child.on("close", (code, signal) => {
      const exitCode = signal ? 1 : (code ?? 1);
      process.stdout.write(`::endgroup::\n${exitCode === 0 ? "passed" : `FAILED (exit ${exitCode})`}: ${title}\n`);
      log.write(`=== exit ${exitCode} after ${Math.round((Date.now() - started) / 1000)}s\n`);
      resolve({ exitCode, output });
    });
  });
}

// The typecheck lane prints a summary table of its tasks at the end.
function parseTypecheckSummary(output) {
  const checks = {};
  const text = stripAnsi(output);
  const start = text.lastIndexOf("Typecheck lane summary");
  if (start < 0) return checks;
  for (const line of text.slice(start).split("\n").slice(1)) {
    const match = /^ {2}(\S.*?)\s{2,}.*?(passed|FAILED(?: \(exit \d+\))?|skipped|not run)\s*$/.exec(line);
    if (!match) {
      if (line.trim()) break;
      continue;
    }
    const [, name, state] = match;
    if (state === "passed") checks[`typecheck:${name.trim()}`] = "passed";
    else if (state.startsWith("FAILED")) checks[`typecheck:${name.trim()}`] = "failed";
    // A skipped or not-run task has no result.
  }
  return checks;
}

const started = Date.now();
const result = {
  schema: RESULT_SCHEMA,
  lane: lane.id,
  tree: values.tree,
  treeSha: values["tree-sha"],
  baseSha: values["base-sha"],
  exitCode: 0,
  checks: {},
  findings: [],
};

if (lane.kind === "policy") {
  for (const check of POLICY_CHECKS) {
    const { exitCode, output } = await run("bash", ["-o", "pipefail", "-c", check.run], `policy ${check.id}`);
    result.checks[`policy:${check.id}`] = exitCode === 0 ? "passed" : "failed";
    if (exitCode !== 0) result.exitCode ||= exitCode;
    if (exitCode !== 0) result.findings.push(...parsePolicyFindings(`policy:${check.id}`, output));
  }
} else if (lane.kind === "command") {
  const [command, ...args] = lane.command;
  const { exitCode, output } = await run(command, [...args, "--full"], lane.id);
  result.exitCode = exitCode;
  Object.assign(result.checks, parseTypecheckSummary(output));
  result.findings.push(...parseTscErrors(output));
} else if (lane.kind === "task") {
  let args = lane.args;
  if (values["files-from"]) {
    const source = JSON.parse(readFileSync(values["files-from"], "utf8"));
    const head = execFileSync("git", ["rev-parse", "HEAD"], { encoding: "utf8" }).trim();
    const { manifest, dropped, order } = selectionManifest(lane, source, { head, exists: existsSync });
    const selectionFile = path.join(out, "selection.json");
    writeFileSync(selectionFile, `${JSON.stringify(manifest, null, 2)}\n`);
    env.PAPERCLIP_CI_TEST_SELECTION = selectionFile;
    args = ["--shard-index", "0", "--shard-count", "1"];
    result.filesFrom = { tree: source.tree, dropped, ordered: Boolean(order) };
    if (order) {
      const orderFile = path.join(out, "file-order.json");
      writeFileSync(orderFile, `${JSON.stringify(order, null, 2)}\n`);
      env.PAPERCLIP_GATE_FILE_ORDER = orderFile;
      const preload = fileURLToPath(new URL("./file-order-preload.mjs", import.meta.url));
      env.NODE_OPTIONS = [env.NODE_OPTIONS, `--import=${pathToFileURL(preload).href}`].filter(Boolean).join(" ");
    }
    const files = Object.values(manifest.lanes)[0].shards[0];
    console.log(
      `patch-gate: ${lane.id} runs the ${Object.values(files)[0].length} files ${source.tree} ran there, ` +
        `${order ? `in ${source.tree}'s order` : `in vitest's order (${source.tree} recorded none)`}; not here: ${dropped.join(", ") || "none"}`,
    );
  }
  env.CI_TASK = lane.task;
  env.CI_TASK_ARGS = JSON.stringify(args);
  env.CI_FORCE_TASKS = "true";
  const { exitCode, output } = await run("node", ["scripts/ci/run-task.mjs"], `${lane.task} ${lane.args.join(" ")}`);
  result.exitCode = exitCode;
  result.stalled = parseStalledFiles(output);
} else {
  throw new Error(`unknown lane kind ${lane.kind}`);
}

// Every lane can run tests. Upstream's reporters recorded each one.
const profile = { tests: {}, files: {} };
const profileTexts = readdirSync(profileDir)
  .filter((name) => name.endsWith(".ndjson"))
  .map((name) => readFileSync(path.join(profileDir, name), "utf8"));
for (const text of profileTexts) parseProfile(text, profile);
// The order the lane started its vitest files, for a rerun on base.
if (lane.kind === "task") result.fileOrder = parseFileOrder(profileTexts);
for (const [key, status] of Object.entries(profile.files)) result.checks[`file:${key}`] = status;
for (const [key, status] of Object.entries(profile.tests)) result.checks[`test:${key}`] = status;
result.checks[`lane:${lane.id}`] = result.exitCode === 0 ? "passed" : "failed";
result.durationMs = Date.now() - started;

await new Promise((resolve) => log.end(resolve));
writeFileSync(path.join(out, "result.json"), `${JSON.stringify(result, null, 2)}\n`);
const counted = Object.values(result.checks);
console.log(
  `patch-gate: lane ${lane.id} on ${values.tree} exited ${result.exitCode}; ` +
    `${counted.filter((s) => s === "passed").length} passed, ${counted.filter((s) => s === "failed").length} failed, ` +
    `${result.findings.length} findings`,
);

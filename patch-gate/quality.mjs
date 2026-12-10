#!/usr/bin/env node
// Quality gates for each patch: the lines a patch changes, judged against the
// tree before it (base + the patches before it). See README.md.
//
//   node quality.mjs static --plan <plan.json> --out <quality-static.json>
//     Run in the stack checkout (full history). Size, trailers, test change and
//     upstream rules for every patch. Writes the per-patch job matrix to
//     $GITHUB_OUTPUT as quality_matrix.
//   node quality.mjs semgrep --prev <sha> --out <dir>
//     Run in a clean checkout of the patch's tree (full history), before
//     anything is installed. New findings only. Writes <dir>/semgrep-summary.json.
//   node quality.mjs dynamic --tree <id> --sha <sha> --prev <sha> --out <dir>
//     Run next, with dependencies, coverage-v8 and Stryker installed.
//     Changed-line coverage, then Stryker on the changed lines. Writes
//     <dir>/result.json (patch-quality.tree@1) with the Semgrep summary.
//   node quality.mjs report --static <quality-static.json> --results <dir> --out <report.json>
//     Joins both, writes the job summary and fails if any patch fails.

import { execFileSync, spawnSync } from "node:child_process";
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { parseArgs } from "node:util";
import { parseChangedLines } from "./parse.mjs";
import {
  changedLineCoverage,
  checkSize,
  checkTests,
  checkTrailers,
  checkUpstreamRules,
  coverageStatus,
  fixupSubject,
  isSourceFile,
  isTestFile,
  LEDGER,
  mutateRanges,
  parseAddedLines,
  parseLcov,
  parseTrailers,
  renderQualityTable,
  rowVerdict,
  summarizeMutation,
  summarizeSemgrep,
  THRESHOLDS,
} from "./quality-lib.mjs";

const git = (...args) => execFileSync("git", args, { encoding: "utf8", maxBuffer: 256 * 1024 * 1024 }).trim();
const lines = (text) => text.split("\n").filter(Boolean);
const countLines = (sha, file) => {
  try {
    return execFileSync("git", ["show", `${sha}:${file}`], { encoding: "utf8", maxBuffer: 256 * 1024 * 1024, stdio: ["ignore", "pipe", "ignore"] }).split("\n").length;
  } catch {
    return 0;
  }
};

function output(name, value) {
  const text = typeof value === "string" ? value : JSON.stringify(value);
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `${name}=${text}\n`);
  console.log(`${name}=${text}`);
}

// The messages that make up a patch: its own commit and, for a merged PR, the
// PR's commits. Docs-only ledger commits folded into the patch are left out.
// A `fixup!` commit brings in the message of the patch it fixes.
function patchMessages(tree, baseSha) {
  const messages = [];
  for (const commit of tree.commits.filter((entry) => !entry.docsOnly)) {
    messages.push(git("log", "-1", "--format=%B", commit.sha));
    const parents = git("rev-list", "--parents", "-n", "1", commit.sha).split(" ").slice(1);
    if (parents.length > 1) {
      for (const sha of lines(git("rev-list", "--no-merges", `${parents[0]}..${commit.sha}`))) messages.push(git("log", "-1", "--format=%B", sha));
    }
  }
  const subjects = lines(git("log", "--no-merges", "--format=%H %s", `${baseSha}..${tree.sha}`)).map((line) => [line.slice(0, 40), line.slice(41)]);
  for (const message of [...messages]) {
    const target = fixupSubject(message);
    const found = target && subjects.find(([, subject]) => subject === target);
    if (found) messages.push(git("log", "-1", "--format=%B", found[0]));
  }
  return messages;
}

function staticGates({ planFile, out }) {
  const plan = JSON.parse(readFileSync(planFile, "utf8"));
  const baseFiles = new Set(lines(git("ls-tree", "-r", "--name-only", plan.baseSha)));
  const rows = [];
  let prev = plan.baseSha;
  for (const tree of plan.trees.filter((entry) => entry.kind === "prefix")) {
    const messages = patchMessages(tree, plan.baseSha);
    const trailers = parseTrailers(messages);
    const numstat = lines(git("diff", "--numstat", "--no-renames", prev, tree.sha)).map((line) => {
      const [added, deleted, file] = line.split("\t");
      return { file, added: added === "-" ? 0 : Number(added), deleted: deleted === "-" ? 0 : Number(deleted) };
    });
    const files = numstat.map((entry) => entry.file).filter((file) => !LEDGER.has(file));
    const addedLines = parseAddedLines(git("diff", "-U0", "--no-color", "--no-ext-diff", "--no-renames", prev, tree.sha));
    const lineCounts = Object.fromEntries(files.filter((file) => !isTestFile(file)).map((file) => [file, { before: countLines(prev, file), after: countLines(tree.sha, file) }]));
    rows.push({
      tree: tree.id,
      patchIndex: tree.patchIndex,
      sha: tree.sha,
      prev,
      subject: tree.subject,
      trailers: checkTrailers(trailers, { ledgerOnly: files.length === 0 }),
      tests: checkTests(files, trailers),
      size: checkSize(numstat, baseFiles, trailers),
      rules: files.length === 0 ? { status: "n/a", problems: [], internalRefs: [], comments: [], over1000: [] } : checkUpstreamRules({ messages, addedLines, lineCounts }),
      sourceFiles: files.filter(isSourceFile),
    });
    prev = tree.sha;
  }
  writeFileSync(out, `${JSON.stringify({ schema: "patch-quality.static@1", stack: plan.stack, baseRef: plan.baseRef, thresholds: THRESHOLDS, rows }, null, 2)}\n`);
  const include = rows.map((row) => ({ tree: row.tree, sha: row.sha, prev: row.prev, name: `quality-${row.tree}` }));
  output("quality_matrix", { include });
  for (const row of rows) console.log(`  ${row.tree}  ${row.sha.slice(0, 9)}  size ${row.size.status}  trailers ${row.trailers.status}  tests ${row.tests.status}  rules ${row.rules.status}`);
}

// Runs a command with a time limit and keeps its output in <out>/<name>.log.
function run(name, command, args, { out, timeoutMinutes, env = {} }) {
  console.log(`::group::${name}: ${command} ${args.join(" ").slice(0, 500)}`);
  const started = Date.now();
  const result = spawnSync(command, args, {
    encoding: "utf8",
    maxBuffer: 512 * 1024 * 1024,
    timeout: timeoutMinutes * 60_000,
    env: { ...process.env, ...env },
  });
  const log = `${result.stdout ?? ""}\n${result.stderr ?? ""}`;
  writeFileSync(path.join(out, `${name}.log`), log);
  console.log(log.slice(-20_000));
  console.log("::endgroup::");
  const timedOut = result.error?.code === "ETIMEDOUT" || result.signal === "SIGTERM";
  return { status: result.status, timedOut, seconds: Math.round((Date.now() - started) / 1000), error: result.error?.message };
}

function semgrep({ prev, out }) {
  mkdirSync(out, { recursive: true });
  const file = path.join(out, "semgrep.json");
  const ran = run("semgrep", "semgrep", ["scan", "--config", "p/default", "--baseline-commit", prev, "--json", "--output", file, "--metrics", "off", "--disable-version-check"], {
    out,
    timeoutMinutes: 25,
  });
  const summary = existsSync(file)
    ? { ...summarizeSemgrep(JSON.parse(readFileSync(file, "utf8"))), seconds: ran.seconds }
    : { status: "error", error: ran.timedOut ? "timed out" : `semgrep exited ${ran.status}` };
  writeFileSync(path.join(out, "semgrep-summary.json"), `${JSON.stringify(summary, null, 2)}\n`);
}

// Test files that failed in the vitest JSON report, relative to the tree.
function failedTestFiles(reportFile) {
  if (!existsSync(reportFile)) return [];
  const report = JSON.parse(readFileSync(reportFile, "utf8"));
  return (report.testResults ?? []).filter((result) => result.status === "failed").map((result) => path.relative(process.cwd(), result.name));
}

function coverage({ changedLines, changedFiles, out }) {
  const sources = Object.keys(changedLines).filter(isSourceFile);
  const tests = changedFiles.filter((file) => isTestFile(file) && /\.(test|spec)\.[cm]?[jt]sx?$/.test(file) && existsSync(file));
  const dir = path.join(out, "coverage");
  const jsonFile = path.join(out, "vitest.json");
  const ran = run(
    "coverage",
    "node_modules/.bin/vitest",
    [
      "related",
      ...sources,
      ...tests,
      "--run",
      "--passWithNoTests",
      "--reporter=default",
      "--reporter=json",
      `--outputFile.json=${jsonFile}`,
      "--coverage.enabled",
      "--coverage.provider=v8",
      "--coverage.reporter=lcovonly",
      "--coverage.reportOnFailure",
      `--coverage.reportsDirectory=${dir}`,
    ],
    { out, timeoutMinutes: 40, env: { PAPERCLIP_CI_PROFILE: "false" } },
  );
  const failing = failedTestFiles(jsonFile);
  const lcovFile = path.join(dir, "lcov.info");
  if (!existsSync(lcovFile)) return { result: { status: "error", error: ran.timedOut ? "timed out" : `vitest exited ${ran.status}, no lcov` }, failing };
  const lcov = parseLcov(readFileSync(lcovFile, "utf8"));
  const text = Object.fromEntries(sources.map((file) => [file, existsSync(file) ? readFileSync(file, "utf8") : ""]));
  const measured = changedLineCoverage({ changedLines, lcov, sources: text });
  return { result: { status: coverageStatus(measured), ...measured, failingTestFiles: failing, seconds: ran.seconds }, failing };
}

function mutation({ changedLines, failing, out }) {
  const ranges = mutateRanges(changedLines);
  if (ranges.length === 0) return { status: "n/a", score: null, survived: 0, noCoverage: 0, survivors: [] };
  // Stryker stops when any related test fails before mutation. Tests that
  // already failed in the coverage run are taken out of this throwaway
  // checkout, and the report lists them.
  for (const file of failing) rmSync(file, { force: true });
  const reportFile = path.join(out, "mutation.json");
  const config = {
    testRunner: "vitest",
    plugins: ["@stryker-mutator/vitest-runner"],
    vitest: { related: true, configFile: "vitest.config.ts" },
    inPlace: true,
    coverageAnalysis: "perTest",
    reporters: ["json", "clear-text"],
    jsonReporter: { fileName: reportFile },
    tempDirName: path.join(os.tmpdir(), "stryker-tmp"),
    concurrency: Math.max(1, os.availableParallelism() - 1),
    timeoutMS: 60_000,
    cleanTempDir: "always",
  };
  const configFile = path.join(os.tmpdir(), "stryker.config.json");
  writeFileSync(configFile, JSON.stringify(config, null, 2));
  const ran = run("mutation", "node_modules/.bin/stryker", ["run", configFile, "--mutate", ranges.join(",")], { out, timeoutMinutes: 150 });
  if (!existsSync(reportFile)) return { status: "error", error: ran.timedOut ? "timed out" : `stryker exited ${ran.status}`, excludedFailingTests: failing };
  return { ...summarizeMutation(JSON.parse(readFileSync(reportFile, "utf8"))), excludedFailingTests: failing, ranges: ranges.length, seconds: ran.seconds };
}

function dynamicGates({ tree, sha, prev, out }) {
  mkdirSync(out, { recursive: true });
  const diff = git("diff", "-U0", "--no-color", "--no-ext-diff", "--no-renames", prev, sha);
  const changedLines = Object.fromEntries(Object.entries(parseChangedLines(diff)).filter(([file]) => !LEDGER.has(file)));
  const changedFiles = lines(git("diff", "--name-only", "--no-renames", "--diff-filter=d", prev, sha));
  const result = { schema: "patch-quality.tree@1", tree, sha, prev };
  const semgrepFile = path.join(out, "semgrep-summary.json");
  result.semgrep = existsSync(semgrepFile) ? JSON.parse(readFileSync(semgrepFile, "utf8")) : { status: "error", error: "semgrep did not run" };
  writeFileSync(path.join(out, "result.json"), `${JSON.stringify(result, null, 2)}\n`);
  if (!Object.keys(changedLines).some(isSourceFile)) {
    result.coverage = { status: "n/a", covered: 0, total: 0, pct: null };
    result.mutation = { status: "n/a", score: null, survived: 0, noCoverage: 0, survivors: [] };
  } else {
    const measured = coverage({ changedLines, changedFiles, out });
    result.coverage = measured.result;
    writeFileSync(path.join(out, "result.json"), `${JSON.stringify(result, null, 2)}\n`);
    result.mutation = mutation({ changedLines, failing: measured.failing, out });
  }
  writeFileSync(path.join(out, "result.json"), `${JSON.stringify(result, null, 2)}\n`);
  console.log(JSON.stringify({ semgrep: result.semgrep.status, coverage: result.coverage.status, mutation: result.mutation.status }));
}

function readResults(dir) {
  const results = {};
  if (!existsSync(dir)) return results;
  for (const entry of readdirSync(dir)) {
    const file = path.join(dir, entry, "result.json");
    if (!existsSync(file)) continue;
    const result = JSON.parse(readFileSync(file, "utf8"));
    results[result.tree] = result;
  }
  return results;
}

function report({ staticFile, resultsDir, out }) {
  const stat = JSON.parse(readFileSync(staticFile, "utf8"));
  const results = readResults(resultsDir);
  const rows = stat.rows.map((row) => {
    const dynamic = results[row.tree] ?? {};
    const merged = { ...row, semgrep: dynamic.semgrep, coverage: dynamic.coverage, mutation: dynamic.mutation };
    return { ...merged, verdict: rowVerdict(merged) };
  });
  const verdict = rows.some((row) => row.verdict === "fail") ? "fail" : rows.some((row) => row.verdict === "incomplete") ? "incomplete" : "pass";
  const runUrl = process.env.GITHUB_RUN_ID ? `${process.env.GITHUB_SERVER_URL}/${process.env.GITHUB_REPOSITORY}/actions/runs/${process.env.GITHUB_RUN_ID}` : null;
  writeFileSync(out, `${JSON.stringify({ schema: "patch-quality.report@1", stack: stat.stack, baseRef: stat.baseRef, thresholds: stat.thresholds, verdict, runUrl, rows }, null, 2)}\n`);
  const summary = `${renderQualityTable(rows, stat.thresholds)}\nVerdict: **${verdict}**. Survivors, uncovered lines and findings for each patch are in the \`patch-quality-report\` artifact.\n`;
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, summary);
  console.log(summary);
  if (verdict !== "pass") process.exitCode = 1;
}

const [command, ...rest] = process.argv.slice(2);
const { values } = parseArgs({
  args: rest,
  options: {
    plan: { type: "string" },
    out: { type: "string" },
    tree: { type: "string" },
    sha: { type: "string" },
    prev: { type: "string" },
    static: { type: "string" },
    results: { type: "string" },
  },
});
if (command === "semgrep") semgrep({ prev: values.prev, out: values.out });
else if (command === "static") staticGates({ planFile: values.plan, out: values.out });
else if (command === "dynamic") dynamicGates({ tree: values.tree, sha: values.sha, prev: values.prev, out: values.out });
else if (command === "report") report({ staticFile: values.static, resultsDir: values.results, out: values.out });
else throw new Error("usage: quality.mjs static|semgrep|dynamic|report ...");

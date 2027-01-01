#!/usr/bin/env node
// Quality gates for each patch: the lines a patch changes, judged against the
// tree before it (base + the patches before it). See README.md.
//
//   node quality.mjs static --plan <plan.json> --out <quality-static.json> [--upstream-port]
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
import { appendFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { isLedger } from "./ledger.mjs";
import { parseChangedLines } from "./parse.mjs";
import {
  changedLineCoverage,
  checkSize,
  checkTests,
  checkTrailers,
  checkUpstreamRules,
  coverageStatus,
  fixupSubject,
  gateVitestConfig,
  isNodeTestFile,
  isSourceFile,
  isTestFile,
  mergeLcov,
  mergeMutationReports,
  mutateRanges,
  owningProject,
  parseAddedLines,
  parseLcov,
  parseTrailers,
  readResults,
  rebaseLcov,
  renderQualityTable,
  selectTestGroups,
  rowVerdict,
  summarizeMutation,
  summarizeSemgrep,
  vitestProjects,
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

function staticGates({ planFile, out, upstreamPort }) {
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
    const files = numstat.map((entry) => entry.file).filter((file) => !isLedger(file));
    const addedLines = parseAddedLines(git("diff", "-U0", "--no-color", "--no-ext-diff", "--no-renames", prev, tree.sha));
    const lineCounts = Object.fromEntries(files.filter((file) => !isTestFile(file)).map((file) => [file, { before: countLines(prev, file), after: countLines(tree.sha, file) }]));
    rows.push({
      tree: tree.id,
      patchIndex: tree.patchIndex,
      sha: tree.sha,
      prev,
      subject: tree.subject,
      trailers: checkTrailers(trailers, { ledgerOnly: files.length === 0, upstreamPort }),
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
function run(name, command, args, { out, timeoutMinutes, env = {}, logName = name }) {
  console.log(`::group::${name}: ${command} ${args.join(" ").slice(0, 500)}`);
  const started = Date.now();
  const result = spawnSync(command, args, {
    encoding: "utf8",
    maxBuffer: 512 * 1024 * 1024,
    timeout: timeoutMinutes * 60_000,
    env: { ...process.env, ...env },
  });
  const log = `${result.stdout ?? ""}\n${result.stderr ?? ""}`;
  writeFileSync(path.join(out, `${logName}.log`), log);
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

const CONFIG_NAMES = ["vitest.config.ts", "vitest.config.mts", "vitest.config.js", "vitest.config.mjs"];
const GATE_CONFIG = "vitest.patch-gate.config.mts";

// The tests for this patch, by vitest project, each with a gate config that
// runs only those tests. See selectTestGroups.
function testGroups({ sources, changedFiles }) {
  const projects = existsSync("vitest.config.ts") ? vitestProjects(readFileSync("vitest.config.ts", "utf8")) : [];
  const tracked = lines(git("ls-files"));
  const configDirs = new Set(tracked.filter((file) => CONFIG_NAMES.includes(path.posix.basename(file))).map((file) => path.posix.dirname(file)).filter((dir) => dir !== "."));
  const projectOf = (file) => owningProject(file, projects, configDirs);
  const testFiles = tracked.filter((file) => /\.(test|spec)\.[cm]?[jt]sx?$/.test(file));
  const changedTests = changedFiles.filter((file) => /\.(test|spec)\.[cm]?[jt]sx?$/.test(file) && existsSync(file));
  const groups = selectTestGroups({ sources, changedTests, projectOf, testFilesIn: (dir) => testFiles.filter((file) => file.startsWith(`${dir}/`)) });
  // node:test files run under node, not vitest, in one group of their own.
  const nodeTests = new Set();
  for (const tests of Object.values(groups)) for (const test of tests) if (isNodeTestFile(readFileSync(test, "utf8"))) nodeTests.add(test);
  const vitestGroups = Object.entries(groups)
    .map(([dir, tests]) => [dir, tests.filter((test) => !nodeTests.has(test))])
    .filter(([, tests]) => tests.length > 0);
  const nodeGroup = nodeTests.size ? [{ dir: ".", tests: [...nodeTests].sort(), runner: "node" }] : [];
  return [...nodeGroup, ...vitestGroups.map(([dir, tests]) => {
    const base = CONFIG_NAMES.find((name) => existsSync(path.join(dir, name)));
    const configFile = path.join(dir, GATE_CONFIG);
    writeFileSync(configFile, gateVitestConfig({ hasBaseConfig: Boolean(base), baseConfigFile: `./${base}`, tests, dir, root: path.resolve(dir) }));
    return { dir, tests, configFile, runner: "vitest" };
  })];
}

// node:test files that fail on their own, for a node group that exited non-zero.
function failingNodeTests(tests) {
  return tests.filter((test) => spawnSync(process.execPath, ["--test", test], { stdio: "ignore", timeout: 10 * 60_000 }).status !== 0);
}

function nodeCoverage({ group, name, dir, out }) {
  mkdirSync(dir, { recursive: true });
  const lcovFile = path.join(dir, "lcov.info");
  const ran = run(
    `${name} (node:test, ${group.tests.length} test files)`,
    process.execPath,
    ["--test", "--experimental-test-coverage", "--test-reporter=spec", "--test-reporter-destination=stdout", "--test-reporter=lcov", `--test-reporter-destination=${lcovFile}`, ...group.tests],
    { out, timeoutMinutes: 30, logName: name },
  );
  return { ran, lcovFile, failing: ran.status === 0 ? [] : failingNodeTests(group.tests) };
}

function coverage({ changedLines, groups, out }) {
  const sources = Object.keys(changedLines).filter(isSourceFile);
  const runs = [];
  const failing = [];
  const notes = [];
  let seconds = 0;
  for (const [index, group] of groups.entries()) {
    const name = `coverage-${index + 1}`;
    const dir = path.join(out, name);
    const jsonFile = path.join(out, `${name}.json`);
    if (group.runner === "node") {
      const node = nodeCoverage({ group, name, dir, out });
      seconds += node.ran.seconds;
      failing.push(...node.failing);
      if (existsSync(node.lcovFile)) runs.push(rebaseLcov(parseLcov(readFileSync(node.lcovFile, "utf8")), "."));
      else notes.push(`node:test: ${node.ran.timedOut ? "timed out" : `node --test exited ${node.ran.status}, no lcov`}`);
      continue;
    }
    const ran = run(
      `${name} (${group.dir}, ${group.tests.length} test files)`,
      path.resolve("node_modules/.bin/vitest"),
      [
        "run",
        "--config",
        path.resolve(group.configFile),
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
      { out, timeoutMinutes: 30, env: { PAPERCLIP_CI_PROFILE: "false" }, logName: name },
    );
    seconds += ran.seconds;
    failing.push(...failedTestFiles(jsonFile));
    const lcovFile = path.join(dir, "lcov.info");
    if (existsSync(lcovFile)) runs.push(rebaseLcov(parseLcov(readFileSync(lcovFile, "utf8")), group.dir));
    else notes.push(`${group.dir}: ${ran.timedOut ? "timed out" : `vitest exited ${ran.status}, no lcov`}`);
  }
  if (notes.length) return { result: { status: "error", error: notes.join("; "), groups: groups.map(({ dir, tests, runner }) => ({ dir, tests, runner })) }, failing };
  const text = Object.fromEntries(sources.map((file) => [file, existsSync(file) ? readFileSync(file, "utf8") : ""]));
  const measured = changedLineCoverage({ changedLines, lcov: mergeLcov(...runs), sources: text });
  return { result: { status: coverageStatus(measured), ...measured, failingTestFiles: failing, groups: groups.map(({ dir, tests, runner }) => ({ dir, tests, runner })), seconds }, failing };
}

// A mutant can make the code under test signal any process, the runner's agent
// included, so Stryker's test runners get a PID namespace of their own.
const ISOLATED_NODE = fileURLToPath(new URL("./isolated-node", import.meta.url));
const ISOLATE_FORKS = new URL("./isolate-forks.mjs", import.meta.url).href;

function mutation({ changedLines, groups, failing, out }) {
  const ranges = mutateRanges(changedLines);
  if (ranges.length === 0) return { status: "n/a", score: null, survived: 0, noCoverage: 0, survivors: [] };
  // Stryker stops when any test fails before mutation. Tests that already
  // failed in the coverage run are taken out of this throwaway checkout and
  // out of the gate configs, and the report lists them.
  for (const file of failing) rmSync(file, { force: true });
  const reports = [];
  const notes = [];
  let seconds = 0;
  for (const [index, group] of groups.entries()) {
    const tests = group.tests.filter((test) => !failing.includes(test));
    if (tests.length === 0) continue;
    if (group.runner === "vitest" && tests.length !== group.tests.length) {
      const base = CONFIG_NAMES.find((name) => existsSync(path.join(group.dir, name)));
      writeFileSync(group.configFile, gateVitestConfig({ hasBaseConfig: Boolean(base), baseConfigFile: `./${base}`, tests, dir: group.dir, root: path.resolve(group.dir) }));
    }
    const name = `mutation-${index + 1}`;
    const reportFile = path.join(out, `${name}.json`);
    // node:test files use Stryker's command runner: every mutant runs the
    // whole group, and Stryker cannot tell uncovered mutants from survivors.
    const runner =
      group.runner === "node"
        ? { testRunner: "command", commandRunner: { command: [ISOLATED_NODE, "--test", ...tests].map((arg) => JSON.stringify(arg)).join(" ") }, coverageAnalysis: "off" }
        : { testRunner: "vitest", plugins: ["@stryker-mutator/vitest-runner"], vitest: { related: false, configFile: path.resolve(group.configFile) }, coverageAnalysis: "perTest" };
    const config = {
      ...runner,
      inPlace: true,
      reporters: ["json", "clear-text"],
      jsonReporter: { fileName: reportFile },
      tempDirName: path.join(os.tmpdir(), "stryker-tmp"),
      concurrency: Math.max(1, os.availableParallelism() - 1),
      timeoutMS: 60_000,
      dryRunTimeoutMinutes: 30,
      cleanTempDir: "always",
    };
    const configFile = path.join(os.tmpdir(), `stryker-${index + 1}.config.json`);
    writeFileSync(configFile, JSON.stringify(config, null, 2));
    const ran = run(`${name} (${group.runner === "node" ? "node:test" : group.dir}, ${tests.length} test files)`, process.execPath, ["--import", ISOLATE_FORKS, "node_modules/@stryker-mutator/core/bin/stryker.js", "run", configFile, "--mutate", ranges.join(",")], {
      out,
      timeoutMinutes: 90,
      logName: name,
    });
    seconds += ran.seconds;
    if (existsSync(reportFile)) reports.push(JSON.parse(readFileSync(reportFile, "utf8")));
    else notes.push(`${group.dir}: ${ran.timedOut ? "timed out" : `stryker exited ${ran.status}`}`);
  }
  if (notes.length) return { status: "error", error: notes.join("; "), excludedFailingTests: failing };
  if (reports.length === 0) return { status: "n/a", score: null, survived: 0, noCoverage: 0, survivors: [], note: "no passing test runs these lines", excludedFailingTests: failing };
  const merged = mergeMutationReports(reports);
  writeFileSync(path.join(out, "mutation.json"), JSON.stringify(merged));
  return { ...summarizeMutation(merged), excludedFailingTests: failing, ranges: ranges.length, seconds };
}

function dynamicGates({ tree, sha, prev, out }) {
  mkdirSync(out, { recursive: true });
  const diff = git("diff", "-U0", "--no-color", "--no-ext-diff", "--no-renames", prev, sha);
  const changedLines = Object.fromEntries(Object.entries(parseChangedLines(diff)).filter(([file]) => !isLedger(file)));
  const changedFiles = lines(git("diff", "--name-only", "--no-renames", "--diff-filter=d", prev, sha));
  const result = { schema: "patch-quality.tree@1", tree, sha, prev };
  const semgrepFile = path.join(out, "semgrep-summary.json");
  result.semgrep = existsSync(semgrepFile) ? JSON.parse(readFileSync(semgrepFile, "utf8")) : { status: "error", error: "semgrep did not run" };
  writeFileSync(path.join(out, "result.json"), `${JSON.stringify(result, null, 2)}\n`);
  if (!Object.keys(changedLines).some(isSourceFile)) {
    result.coverage = { status: "n/a", covered: 0, total: 0, pct: null };
    result.mutation = { status: "n/a", score: null, survived: 0, noCoverage: 0, survivors: [] };
  } else {
    const groups = testGroups({ sources: Object.keys(changedLines).filter(isSourceFile), changedFiles });
    const measured = coverage({ changedLines, groups, out });
    result.coverage = measured.result;
    writeFileSync(path.join(out, "result.json"), `${JSON.stringify(result, null, 2)}\n`);
    result.mutation = mutation({ changedLines, groups, failing: measured.failing, out });
  }
  writeFileSync(path.join(out, "result.json"), `${JSON.stringify(result, null, 2)}\n`);
  console.log(JSON.stringify({ semgrep: result.semgrep.status, coverage: result.coverage.status, mutation: result.mutation.status }));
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
    "upstream-port": { type: "boolean", default: false },
  },
});
if (command === "semgrep") semgrep({ prev: values.prev, out: values.out });
else if (command === "static") staticGates({ planFile: values.plan, out: values.out, upstreamPort: values["upstream-port"] });
else if (command === "dynamic") dynamicGates({ tree: values.tree, sha: values.sha, prev: values.prev, out: values.out });
else if (command === "report") report({ staticFile: values.static, resultsDir: values.results, out: values.out });
else throw new Error("usage: quality.mjs static|semgrep|dynamic|report ...");

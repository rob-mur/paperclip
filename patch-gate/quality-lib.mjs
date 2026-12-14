// Pure functions for the quality gates (quality.mjs). Each gate judges one
// patch: the lines it changes against the tree before it (base + the patches
// before it). See README.md, "Quality gates".

import { existsSync, readdirSync, readFileSync } from "node:fs";
import path from "node:path";

export const THRESHOLDS = {
  // Share of the patch's changed, executable source lines that its tests run.
  coverage: 80,
  // Share of mutants on covered changed lines that the tests kill.
  mutation: 80,
  // Above either, the patch needs a `Size-reason:` trailer.
  lines: 300,
  files: 10,
};

// The ledger is ours; it never goes upstream and is not part of a patch.
export const LEDGER = new Set(["PATCHES.md"]);

// Upstream's own test-file patterns (.github/scripts/check-pr-test-coverage.mjs).
const TEST_PATTERNS = [/\.test\.(ts|js|tsx|jsx|mjs|cjs)$/, /\.spec\.(ts|js|tsx|jsx|mjs|cjs)$/, /(?:^|\/)tests?\//, /\/__tests__\//];
const SOURCE = /\.(ts|tsx|js|jsx|mjs|cjs|mts|cts)$/;

export const isTestFile = (file) => TEST_PATTERNS.some((pattern) => pattern.test(file));
export const isSourceFile = (file) => SOURCE.test(file) && !file.endsWith(".d.ts") && !isTestFile(file) && !LEDGER.has(file);

const TRAILER_KEYS = ["Upstream", "Remove when", "Backport-of", "No-test-reason", "Size-reason", "Signed-off-by"];
const TRAILER_LINE = new RegExp(`^(${TRAILER_KEYS.join("|")}):[ \\t]*(\\S.*)$`, "i");

// Trailer lines anywhere in the messages, keyed by canonical name. Our patch
// commits put `Upstream:` and `Remove when:` in a paragraph before the
// `Co-authored-by:` block, so only reading git's last-paragraph trailer block
// would miss them.
export function parseTrailers(messages) {
  const trailers = {};
  for (const message of messages) {
    for (const line of message.split("\n")) {
      const match = TRAILER_LINE.exec(line.trim());
      if (!match) continue;
      const key = TRAILER_KEYS.find((name) => name.toLowerCase() === match[1].toLowerCase());
      (trailers[key] ??= []).push(match[2].trim());
    }
  }
  return trailers;
}

// A `fixup!` commit is folded into its patch at the next rebase, so the
// patch's trailers count for it.
export function fixupSubject(message) {
  const subject = message.split("\n")[0];
  if (!subject.startsWith("fixup! ")) return null;
  return subject.replace(/^(fixup! )+/, "");
}

// A backport names its upstream PR in `Backport-of:` (PATCHES.md, Commits).
// A step that changes only the ledger is not a patch. An upstream port is our
// patch on upstream master for an upstream PR, so it must not carry our trailers.
export function checkTrailers(trailers, { ledgerOnly = false, upstreamPort = false } = {}) {
  if (ledgerOnly) return { status: "n/a", missing: [] };
  if (upstreamPort) {
    const carried = ["Upstream", "Backport-of", "Remove when"].filter((key) => trailers[key]);
    return carried.length ? { status: "fail", missing: [], carried } : { status: "n/a", missing: [], reason: "upstream port" };
  }
  const missing = [];
  if (!trailers.Upstream && !trailers["Backport-of"]) missing.push("Upstream");
  if (!trailers["Remove when"]) missing.push("Remove when");
  return { status: missing.length ? "fail" : "pass", missing };
}

export function checkTests(files, trailers) {
  if (files.length === 0) return { status: "n/a", testFiles: [] };
  const testFiles = files.filter(isTestFile);
  if (testFiles.length) return { status: "pass", testFiles };
  if (trailers["No-test-reason"]) return { status: "pass", testFiles, reason: trailers["No-test-reason"][0] };
  return { status: "fail", testFiles };
}

// numstat: [{ file, added, deleted }] with binary files as added = deleted = 0.
export function checkSize(numstat, baseFiles, trailers, thresholds = THRESHOLDS) {
  const counted = numstat.filter((entry) => !LEDGER.has(entry.file));
  const lines = counted.reduce((sum, entry) => sum + entry.added + entry.deleted, 0);
  const upstreamFiles = counted.filter((entry) => baseFiles.has(entry.file)).length;
  const newFiles = counted.length - upstreamFiles;
  const over = [];
  if (lines > thresholds.lines) over.push(`${lines} lines > ${thresholds.lines}`);
  if (upstreamFiles > thresholds.files) over.push(`${upstreamFiles} upstream files > ${thresholds.files}`);
  const reason = trailers["Size-reason"]?.[0];
  const status = over.length === 0 ? "pass" : reason ? "warn" : "fail";
  return { status, lines, upstreamFiles, newFiles, over, ...(reason ? { reason } : {}) };
}

// A line that starts a comment, continues a block comment or closes one.
const isComment = (text) => /^\s*(\/\/|\/\*|\*)/.test(text);
// Vitest reads a test file's environment from this line; upstream's own tests start with it.
const isVitestEnvironment = (text) => /^\s*\/\/ @vitest-environment [\w-]+\s*$/.test(text);

// Upstream's CONTRIBUTING.md rules that a diff can show:
// - no internal ticket ids in commits (only public GitHub issues and PRs),
// - no code comments in a PR,
// - no code file moved from under 1,000 lines to over 1,000 lines.
// Upstream has no DCO and no commit message format; it squash-merges.
export function checkUpstreamRules({ messages, addedLines, lineCounts, internalPrefixes = ["MAC"] }) {
  const idPattern = new RegExp(`\\b(?:${internalPrefixes.join("|")})-\\d+\\b`, "g");
  const internalRefs = [...new Set(messages.flatMap((message) => message.match(idPattern) ?? []))].sort();
  const comments = [];
  for (const [file, added] of Object.entries(addedLines)) {
    if (!SOURCE.test(file) || LEDGER.has(file)) continue;
    for (const { line, text } of added) if (isComment(text) && !isVitestEnvironment(text)) comments.push({ file, line });
  }
  const over1000 = Object.entries(lineCounts)
    .filter(([file, { before, after }]) => SOURCE.test(file) && before < 1000 && after > 1000)
    .map(([file, { before, after }]) => ({ file, before, after }));
  const problems = [];
  if (internalRefs.length) problems.push(`internal ids in messages: ${internalRefs.join(", ")}`);
  if (comments.length) problems.push(`${comments.length} added comment lines`);
  if (over1000.length) problems.push(`over 1,000 lines: ${over1000.map((entry) => entry.file).join(", ")}`);
  return { status: problems.length ? "fail" : "pass", internalRefs, comments, over1000, problems };
}

// Added lines with their new line numbers, from `git diff -U0`.
export function parseAddedLines(diffText) {
  const added = {};
  let file = null;
  let next = 0;
  for (const line of diffText.split("\n")) {
    if (line.startsWith("+++ ")) {
      file = line === "+++ /dev/null" ? null : line.slice(4).replace(/^b\//, "");
      continue;
    }
    const hunk = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(line);
    if (hunk) {
      next = Number(hunk[1]);
      continue;
    }
    if (file && line.startsWith("+")) {
      (added[file] ??= []).push({ line: next, text: line.slice(1) });
      next += 1;
    }
  }
  return added;
}

// lcov text -> { file: Map(line -> hits) }.
export function parseLcov(text) {
  const files = {};
  let current = null;
  for (const line of text.split("\n")) {
    if (line.startsWith("SF:")) {
      current = new Map();
      files[line.slice(3).trim()] = current;
    } else if (line.startsWith("DA:") && current) {
      const [number, hits] = line.slice(3).split(",");
      current.set(Number(number), Number(hits));
    } else if (line === "end_of_record") current = null;
  }
  return files;
}

// A line counts as code when it is not blank, not only a comment and not only
// closing brackets. Used for files no test loaded, so lcov has no record.
const isCodeLine = (text) => text !== undefined && text.trim() !== "" && !isComment(text) && !/^[\s)}\];,]*$/.test(text);

const TYPE_START = /^\s*(export\s+)?(declare\s+)?(interface|type)\s+[A-Za-z_$][\w$]*/;
const TYPE_IMPORT = /^\s*(import|export)\s+type\s/;

// Lines of TypeScript declarations that emit no code: interfaces, type
// aliases and type-only imports or exports. A file that holds only these is
// never loaded at run time, so it has no lcov record.
export function typeOnlyLines(text) {
  const out = new Set();
  const all = text.split("\n");
  for (let i = 0; i < all.length; i += 1) {
    if (!TYPE_START.test(all[i]) && !TYPE_IMPORT.test(all[i])) continue;
    let depth = 0;
    let j = i;
    for (; j < all.length; j += 1) {
      for (const ch of all[j]) {
        if (ch === "{" || ch === "(" || ch === "[") depth += 1;
        else if (ch === "}" || ch === ")" || ch === "]") depth -= 1;
      }
      out.add(j + 1);
      const trimmed = all[j].trim();
      if (depth <= 0 && (trimmed.endsWith(";") || (trimmed.endsWith("}") && !/^\s*[|&]/.test(all[j + 1] ?? "")) || /\bfrom\s+["'][^"']+["']$/.test(trimmed))) break;
    }
    i = j;
  }
  return out;
}

// A test file written for node:test, which vitest and its Stryker runner
// cannot run.
export const isNodeTestFile = (text) => /from\s+["']node:test["']|require\(\s*["']node:test["']\s*\)/.test(text);

// A line that ends a statement or opens a block. An object or array literal
// opened inside an expression (after "(", "=", ",", "[", ":" or "return")
// does not end it. The "}" that closes a template interpolation "${...}" is
// not a block end, so interpolations are removed first.
const endsStatement = (line) => {
  const trimmed = line.replace(/\$\{(?:[^{}]|\{[^{}]*\})*\}/g, "").replace(/\/\/.*$/, "").trimEnd();
  if (/[;}]$/.test(trimmed)) return true;
  return /\{$/.test(trimmed) && !/(?:[(=,[:]|\breturn)\s*\{$/.test(trimmed);
};

// v8 coverage (vitest 5) marks only the first line of a statement. A changed
// line inside a statement that spans several lines (a condition split over
// lines, a template string, an argument list) takes the hits of the line where
// that statement starts: the nearest line above with a hit count, when no line
// between them ends a statement. Otherwise the line has no hit count of its own.
function statementHits(hits, text, n) {
  for (let start = n - 1; start >= 1; start -= 1) {
    if (start < n - 1 && endsStatement(text[start - 1] ?? "")) return undefined;
    if (hits.has(start)) return endsStatement(text[start - 1] ?? "") ? undefined : hits.get(start);
  }
  return undefined;
}

// changedLines: { file: [line] } of the patch; sources: { file: text } of the
// tree, for files missing from lcov. Only source files count.
export function changedLineCoverage({ changedLines, lcov, sources }) {
  let covered = 0;
  let total = 0;
  const uncovered = {};
  const unloaded = [];
  for (const [file, numbers] of Object.entries(changedLines)) {
    if (!isSourceFile(file) || numbers.length === 0) continue;
    const hits = lcov[file];
    if (!hits) {
      const raw = sources[file] ?? "";
      const text = raw.split("\n");
      const types = /\.[cm]?tsx?$/.test(file) ? typeOnlyLines(raw) : new Set();
      const code = numbers.filter((n) => isCodeLine(text[n - 1]) && !types.has(n));
      if (code.length) {
        unloaded.push(file);
        total += code.length;
        uncovered[file] = code;
      }
      continue;
    }
    const text = (sources[file] ?? "").split("\n");
    const types = /\.[cm]?tsx?$/.test(file) ? typeOnlyLines(sources[file] ?? "") : new Set();
    for (const n of numbers) {
      const count = hits.has(n) ? hits.get(n) : types.has(n) || !isCodeLine(text[n - 1]) ? undefined : statementHits(hits, text, n);
      if (count === undefined) continue;
      total += 1;
      if (count > 0) covered += 1;
      else (uncovered[file] ??= []).push(n);
    }
  }
  const pct = total ? Math.round((covered / total) * 1000) / 10 : null;
  return { covered, total, pct, uncovered, unloaded };
}

export function coverageStatus(coverage, threshold = THRESHOLDS.coverage) {
  if (coverage.total === 0) return "n/a";
  return coverage.pct >= threshold ? "pass" : "fail";
}

// Stryker `--mutate` patterns for the changed source lines: file:start-end.
export function mutateRanges(changedLines) {
  const ranges = [];
  for (const [file, numbers] of Object.entries(changedLines)) {
    if (!isSourceFile(file)) continue;
    const sorted = [...new Set(numbers)].sort((a, b) => a - b);
    let start = null;
    let end = null;
    for (const n of sorted) {
      if (start !== null && n === end + 1) {
        end = n;
        continue;
      }
      if (start !== null) ranges.push(`${file}:${start}-${end}`);
      start = n;
      end = n;
    }
    if (start !== null) ranges.push(`${file}:${start}-${end}`);
  }
  return ranges;
}

// Stryker's JSON report (mutation-testing-report-schema) -> counts and the
// survivors. The score counts only mutants that some test runs, so it measures
// whether the tests check what they run; uncovered lines are the coverage gate's.
export function summarizeMutation(report, threshold = THRESHOLDS.mutation) {
  const counts = { Killed: 0, Survived: 0, NoCoverage: 0, Timeout: 0, CompileError: 0, RuntimeError: 0, Ignored: 0 };
  const survivors = [];
  for (const [file, result] of Object.entries(report.files ?? {})) {
    for (const mutant of result.mutants ?? []) {
      counts[mutant.status] = (counts[mutant.status] ?? 0) + 1;
      if (mutant.status === "Survived" || mutant.status === "NoCoverage") {
        survivors.push({
          file,
          line: mutant.location?.start?.line,
          mutator: mutant.mutatorName,
          replacement: mutant.replacement,
          status: mutant.status,
        });
      }
    }
  }
  const detected = counts.Killed + counts.Timeout;
  const covered = detected + counts.Survived;
  const score = covered ? Math.round((detected / covered) * 1000) / 10 : null;
  const status = covered === 0 ? "n/a" : score >= threshold ? "pass" : "fail";
  return { status, score, killed: counts.Killed, timeout: counts.Timeout, survived: counts.Survived, noCoverage: counts.NoCoverage, errors: counts.CompileError + counts.RuntimeError, survivors };
}

// Semgrep JSON (run with --baseline-commit, so it lists only new findings).
export function summarizeSemgrep(report) {
  const findings = (report.results ?? []).map((result) => ({
    rule: result.check_id,
    file: result.path,
    line: result.start?.line,
    severity: result.extra?.severity,
  }));
  const errors = (report.errors ?? []).filter((error) => error.level === "error" || error.type === "SemgrepError").length;
  return { status: findings.length ? "fail" : "pass", findings, errors };
}

const ICON = { pass: "✅", warn: "⚠️", fail: "❌", "n/a": "➖", missing: "❔", error: "💥" };
const cell = (status, text) => `${ICON[status] ?? "❔"} ${text}`.trim();

function gateCells(row) {
  const { tests, size, trailers, rules, coverage, mutation, semgrep } = row;
  return [
    cell(tests.status, tests.status === "n/a" ? "ledger only" : tests.status === "pass" ? (tests.reason ? "No-test-reason" : `${tests.testFiles.length} test file${tests.testFiles.length === 1 ? "" : "s"}`) : "no test change"),
    coverage ? cell(coverage.status, coverage.total ? `${coverage.pct}% (${coverage.covered}/${coverage.total})` : coverage.status === "n/a" ? "no source lines" : coverage.error ?? "") : cell("missing", "no result"),
    mutation
      ? cell(mutation.status, mutation.score === null || mutation.score === undefined ? mutation.error ?? "no mutants on covered lines" : `${mutation.score}%, ${mutation.survived} survived, ${mutation.noCoverage} uncovered`)
      : cell("missing", "no result"),
    semgrep ? cell(semgrep.status, semgrep.findings ? `${semgrep.findings.length} new` : semgrep.error ?? "") : cell("missing", "no result"),
    cell(size.status, `${size.lines} lines, ${size.upstreamFiles} upstream files${size.newFiles ? ` + ${size.newFiles} new` : ""}`),
    cell(trailers.status, trailers.status === "n/a" ? trailers.reason ?? "ledger only" : trailers.carried ? `must not carry ${trailers.carried.join(", ")}` : trailers.missing.length ? `missing ${trailers.missing.join(", ")}` : "Upstream, Remove when"),
    cell(rules.status, rules.status === "n/a" ? "ledger only" : rules.problems.length ? rules.problems.join("; ") : "ok"),
  ];
}

const GATES = ["tests", "coverage", "mutation", "semgrep", "size", "trailers", "rules"];

// A patch passes when no gate fails and no dynamic result is missing.
export function rowVerdict(row) {
  const statuses = GATES.map((gate) => row[gate]?.status ?? "missing");
  if (statuses.includes("fail")) return "fail";
  if (statuses.includes("missing") || statuses.includes("error")) return "incomplete";
  return "pass";
}

export function renderQualityTable(rows, thresholds = THRESHOLDS) {
  const out = [
    `## Quality gates, per patch`,
    "",
    `Each patch is judged on the lines it changes against the tree before it. Coverage ≥ ${thresholds.coverage}% of changed executable lines; mutation score ≥ ${thresholds.mutation}% of mutants on covered changed lines; size above ${thresholds.lines} lines or ${thresholds.files} upstream files needs \`Size-reason:\`.`,
    "",
    "| # | Patch | Tests | Coverage | Mutation | Semgrep | Size | Trailers | Upstream rules | Result |",
    "| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |",
  ];
  for (const row of rows) {
    const subject = row.subject.replace(/\|/g, "\\|");
    out.push(`| ${row.patchIndex} | \`${row.sha.slice(0, 9)}\` ${subject} | ${gateCells(row).join(" | ")} | ${cell(rowVerdict(row) === "incomplete" ? "missing" : rowVerdict(row), rowVerdict(row))} |`);
  }
  return `${out.join("\n")}\n`;
}

// The `projects` list of the root vitest config: the directories that hold
// their own test suite.
export function vitestProjects(rootConfigText) {
  const block = /projects\s*:\s*\[([\s\S]*?)\]/.exec(rootConfigText);
  if (!block) return [];
  return [...block[1].matchAll(/["']([^"']+)["']/g)].map((match) => match[1].replace(/\/+$/, ""));
}

// The nearest directory above <file> that is a vitest project or has its own
// vitest config. Null when the file is in no project.
export function owningProject(file, projects, configDirs = new Set()) {
  const known = new Set([...projects, ...configDirs]);
  let dir = path.posix.dirname(file);
  while (dir !== "." && dir !== "/" && dir !== "") {
    if (known.has(dir)) return dir;
    dir = path.posix.dirname(dir);
  }
  return null;
}

const testBase = (file) => path.posix.basename(file).replace(/(\.[^.]+)*\.(test|spec)\.[cm]?[jt]sx?$/, "");
const sourceBase = (file) => path.posix.basename(file).replace(/\.[cm]?[jt]sx?$/, "");

// The tests to run for a patch, by project: the test files the patch changed,
// and the tests named after a changed source file (foo.ts -> foo.test.ts,
// foo.ssh.test.ts). Running only these keeps a patch to its own tests instead
// of every suite that imports the file.
export function selectTestGroups({ sources, changedTests, projectOf, testFilesIn }) {
  const groups = {};
  const add = (dir, file) => {
    if (dir === null) return;
    (groups[dir] ??= new Set()).add(file);
  };
  for (const test of changedTests) add(projectOf(test), test);
  const bySource = {};
  for (const source of sources) {
    const dir = projectOf(source);
    if (dir !== null) (bySource[dir] ??= new Set()).add(sourceBase(source));
  }
  for (const [dir, names] of Object.entries(bySource)) {
    for (const test of testFilesIn(dir)) if (names.has(testBase(test))) add(dir, test);
  }
  return Object.fromEntries(Object.entries(groups).map(([dir, files]) => [dir, [...files].sort()]));
}

// A vitest config, written into <dir>, that keeps the project's own config
// (aliases, setup files, pool) but runs only <tests> and measures coverage of
// files outside the project too.
export function gateVitestConfig({ hasBaseConfig, baseConfigFile = "./vitest.config.ts", tests, dir, root }) {
  const include = tests.map((test) => path.posix.relative(dir, test));
  return [
    hasBaseConfig ? `import base from ${JSON.stringify(baseConfigFile)};` : "const base = {};",
    "const test = base.test ?? {};",
    "export default {",
    "  ...base,",
    `  root: ${JSON.stringify(root)},`,
    `  test: { ...test, include: ${JSON.stringify(include)}, coverage: { ...(test.coverage ?? {}), include: undefined, allowExternal: true } },`,
    "};",
    "",
  ].join("\n");
}

// Lcov parsed with parseLcov in <root>, with paths made relative to the repo.
export function rebaseLcov(lcov, root) {
  const out = {};
  for (const [file, hits] of Object.entries(lcov)) {
    const absolute = path.posix.isAbsolute(file) ? file : path.posix.join(root, file);
    out[path.posix.relative(".", absolute)] = hits;
  }
  return out;
}

// Lcov from several runs: a line is covered if any run covered it.
export function mergeLcov(...runs) {
  const out = {};
  for (const run of runs) {
    for (const [file, hits] of Object.entries(run)) {
      const merged = (out[file] ??= new Map());
      for (const [line, count] of hits) merged.set(line, (merged.get(line) ?? 0) + count);
    }
  }
  return out;
}

const MUTANT_RANK = { Killed: 6, Timeout: 5, Survived: 4, RuntimeError: 3, CompileError: 2, NoCoverage: 1, Ignored: 0 };

// Stryker reports from one run per project, as one report. A mutant that any
// run killed counts as killed; one that no run's tests reached stays NoCoverage.
export function mergeMutationReports(reports) {
  const files = {};
  for (const report of reports) {
    for (const [file, result] of Object.entries(report.files ?? {})) {
      const mutants = (files[file] ??= new Map());
      for (const mutant of result.mutants ?? []) {
        const loc = mutant.location?.start ?? {};
        const key = `${loc.line}:${loc.column}:${mutant.mutatorName}:${mutant.replacement}`;
        const prior = mutants.get(key);
        if (!prior || (MUTANT_RANK[mutant.status] ?? 0) > (MUTANT_RANK[prior.status] ?? 0)) mutants.set(key, mutant);
      }
    }
  }
  return { files: Object.fromEntries(Object.entries(files).map(([file, mutants]) => [file, { mutants: [...mutants.values()] }])) };
}

// The tree results downloaded into `dir`, by tree id. download-artifact puts
// each artifact in its own folder, but when only one artifact matches it
// extracts that one straight into `dir`.
export function readResults(dir) {
  const results = {};
  if (!existsSync(dir)) return results;
  const files = [path.join(dir, "result.json"), ...readdirSync(dir).map((entry) => path.join(dir, entry, "result.json"))];
  for (const file of files) {
    if (!existsSync(file)) continue;
    const result = JSON.parse(readFileSync(file, "utf8"));
    results[result.tree] = result;
  }
  return results;
}

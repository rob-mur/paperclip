// Parsers that turn upstream's raw output into comparable results.

const ANSI = /\x1b\[[0-9;?]*[ -\/]*[@-~]/g;
export const stripAnsi = (text) => text.replace(ANSI, "");

// TypeScript diagnostics in both the plain and the pretty format.
const TSC_PLAIN = /^\s*(?:\[[^\]]*\]\s*)?(\S.*?)\((\d+),(\d+)\): error (TS\d+): (.*)$/;
const TSC_PRETTY = /^\s*(?:\[[^\]]*\]\s*)?(\S.*?):(\d+):(\d+) - error (TS\d+): (.*)$/;

export function parseTscErrors(log) {
  const errors = [];
  for (const raw of stripAnsi(log).split("\n")) {
    const match = TSC_PLAIN.exec(raw) ?? TSC_PRETTY.exec(raw);
    if (!match) continue;
    const [, file, line, , code, message] = match;
    errors.push({ check: "typecheck", file: normalizePath(file), line: Number(line), message: `${code}: ${message.trim()}` });
  }
  return errors;
}

// A policy finding is an output line of a failing check that names a repo file,
// with or without a line number.
const FILE_REF = /(?:file:\/\/)?(\/?(?:[\w@.-]+\/)+[\w@.-]+\.(?:[cm]?[jt]sx?|json|ya?ml|sql|toml|rs|md|css|html|sh))(?::(\d+)(?::\d+)?)?/;
// Stack frames and node:test locations point at test code, not at a finding.
const NOT_A_FINDING = /^\s*(?:at |test at |# Subtest|location: |file: )/;

export function parsePolicyFindings(check, log) {
  const findings = [];
  for (const raw of stripAnsi(log).split("\n")) {
    if (NOT_A_FINDING.test(raw)) continue;
    const match = FILE_REF.exec(raw);
    if (!match) continue;
    const file = normalizePath(match[1]);
    if (file.startsWith("/") || file.startsWith("node_modules/")) continue; // Outside the tree.
    // The identity drops line numbers and timings, which our patches can shift.
    const message = raw
      .replace(FILE_REF, file)
      .replace(/\b\d+(?:\.\d+)?\s?(?:ms|s)\b/g, "<time>")
      .replace(/\s+/g, " ")
      .trim();
    findings.push({ check, file, line: match[2] === undefined ? null : Number(match[2]), message });
  }
  return findings;
}

export function normalizePath(file, root = process.env.GITHUB_WORKSPACE || process.cwd()) {
  const prefix = `${root.replace(/\/+$/, "")}/`;
  const relative = file.startsWith(prefix) ? file.slice(prefix.length) : file;
  return relative.replace(/^\.\//, "");
}

// Upstream's CI-profile reporters write one NDJSON record per test and file.
export function parseProfile(ndjsonText, into = { tests: {}, files: {} }) {
  for (const line of ndjsonText.split("\n")) {
    if (!line.trim()) continue;
    let record;
    try { record = JSON.parse(line); } catch { continue; }
    const status = normalizeStatus(record.status);
    if (!status || !record.file) continue;
    if (record.kind === "test" && record.name) {
      mergeStatus(into.tests, `${record.framework}|${record.file}|${record.name}`, status);
    } else if (record.kind === "file") {
      mergeStatus(into.files, `${record.framework}|${record.file}`, status);
    }
  }
  return into;
}

// The vitest files of upstream's CI-profile records, in the order they
// started. A rerun on base runs the files in this order (MAC-1783).
export function parseFileOrder(ndjsonTexts) {
  const starts = new Map();
  for (const text of ndjsonTexts) {
    for (const line of text.split("\n")) {
      if (!line.trim()) continue;
      let record;
      try { record = JSON.parse(line); } catch { continue; }
      if (record.kind !== "file" || record.framework !== "vitest" || !record.file || typeof record.start !== "number") continue;
      starts.set(record.file, Math.min(record.start, starts.get(record.file) ?? Infinity));
    }
  }
  return [...starts].sort((a, b) => a[1] - b[1] || (a[0] < b[0] ? -1 : 1)).map(([file]) => file);
}

function normalizeStatus(status) {
  if (status === "passed" || status === "pass") return "passed";
  if (status === "failed" || status === "fail") return "failed";
  return null; // skipped, pending and todo say nothing about our patches.
}

// The same test can be recorded twice (two invocations). Failure wins.
function mergeStatus(map, key, status) {
  if (map[key] !== "failed") map[key] = status;
}

// Lines added or changed on the new side of `git diff -U0`, per file.
export function parseChangedLines(diffText) {
  const changed = {};
  let file = null;
  for (const line of diffText.split("\n")) {
    if (line.startsWith("+++ ")) {
      file = line === "+++ /dev/null" ? null : line.slice(4).replace(/^b\//, "");
      if (file) changed[file] ??= [];
      continue;
    }
    const hunk = /^@@ -\d+(?:,\d+)? \+(\d+)(?:,(\d+))? @@/.exec(line);
    if (hunk && file) {
      const start = Number(hunk[1]);
      const count = hunk[2] === undefined ? 1 : Number(hunk[2]);
      for (let n = start; n < start + count; n += 1) changed[file].push(n);
    }
  }
  return changed;
}

// Upstream's stalled-file reporter (scripts/ci/stalled-file-reporter.mjs)
// stops a vitest run when a file makes no progress, and names the file in a
// GitHub error annotation. Returns the named files, sorted.
const STALL = /^::error file=([^,]+),title=Test file stopped making progress::/;
const unescapeProperty = (value) =>
  value.replaceAll("%2C", ",").replaceAll("%3A", ":").replaceAll("%0A", "\n").replaceAll("%0D", "\r").replaceAll("%25", "%");

export function parseStalledFiles(log) {
  const files = new Set();
  for (const raw of stripAnsi(log).split("\n")) {
    const match = STALL.exec(raw.trim());
    if (match) files.add(unescapeProperty(match[1]));
  }
  return [...files].sort();
}

import assert from "node:assert/strict";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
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
  typeOnlyLines,
  mergeLcov,
  mergeMutationReports,
  owningProject,
  rebaseLcov,
  selectTestGroups,
  vitestProjects,
  mutateRanges,
  parseAddedLines,
  parseLcov,
  parseTrailers,
  readResults,
  renderQualityTable,
  rowVerdict,
  summarizeMutation,
  summarizeSemgrep,
} from "./quality-lib.mjs";

const PATCH_MESSAGE = `Fail only the SSH transfer when ssh drops its stdin

Body text.

Upstream: https://github.com/paperclipai/paperclip/issues/11943 (MAC-400)
Remove when: ssh-stdin-epipe.test.ts passes on the new tag without this commit

Co-authored-by: Paperclip <noreply@paperclip.ing>`;

test("trailers are found outside git's last trailer paragraph", () => {
  const trailers = parseTrailers([PATCH_MESSAGE]);
  assert.deepEqual(Object.keys(trailers).sort(), ["Remove when", "Upstream"]);
  assert.equal(checkTrailers(trailers).status, "pass");
});

test("a patch without Remove when fails the trailer check", () => {
  const result = checkTrailers(parseTrailers(["Fix a thing\n\nUpstream: #1"]));
  assert.deepEqual(result, { status: "fail", missing: ["Remove when"] });
});

test("a backport passes with Backport-of in place of Upstream", () => {
  const result = checkTrailers(parseTrailers(["Backport\n\nBackport-of: #22548\nRemove when: tag has it"]));
  assert.equal(result.status, "pass");
});

test("an upstream port needs no fork trailers and fails if it carries them", () => {
  assert.deepEqual(checkTrailers(parseTrailers(["Fix a thing"]), { upstreamPort: true }), { status: "n/a", missing: [], reason: "upstream port" });
  const carried = checkTrailers(parseTrailers(["Fix a thing\n\nUpstream: #1\nRemove when: tag has it"]), { upstreamPort: true });
  assert.deepEqual(carried, { status: "fail", missing: [], carried: ["Upstream", "Remove when"] });
  assert.match(renderQualityTable([row({ trailers: carried })]), /must not carry Upstream, Remove when/);
  assert.match(renderQualityTable([row({ trailers: { status: "n/a", missing: [], reason: "upstream port" } })]), /upstream port/);
});

test("a prose line that only mentions upstream is not a trailer", () => {
  assert.deepEqual(parseTrailers(["The upstream fix: not merged yet"]), {});
});

test("a fixup names the patch whose trailers it inherits", () => {
  assert.equal(fixupSubject("fixup! Let an agent install plugins\n\nBody"), "Let an agent install plugins");
  assert.equal(fixupSubject("fixup! fixup! Twice"), "Twice");
  assert.equal(fixupSubject("Fix a thing"), null);
});

test("a step that changes only the ledger has no trailer or test verdict", () => {
  assert.deepEqual(checkTrailers({}, { ledgerOnly: true }), { status: "n/a", missing: [] });
  assert.equal(checkTests([], {}).status, "n/a");
  const table = renderQualityTable([row({ tests: { status: "n/a", testFiles: [] }, trailers: { status: "n/a", missing: [] } })]);
  assert.match(table, /➖ ledger only \|/);
});

test("a patch must change a test unless it gives No-test-reason", () => {
  assert.equal(checkTests(["server/src/a.ts"], {}).status, "fail");
  assert.equal(checkTests(["server/src/a.ts", "server/src/a.test.ts"], {}).status, "pass");
  assert.equal(checkTests(["tests/e2e/flow.spec.ts"], {}).status, "pass");
  const excused = checkTests(["docs/a.md"], { "No-test-reason": ["docs only"] });
  assert.deepEqual(excused, { status: "pass", testFiles: [], reason: "docs only" });
});

test("size counts lines and upstream files, not the ledger or new files", () => {
  const numstat = [
    { file: "PATCHES.md", added: 500, deleted: 0 },
    { file: "fork-patches/a.md", added: 500, deleted: 0 },
    { file: "server/a.ts", added: 10, deleted: 5 },
    { file: "server/new.ts", added: 20, deleted: 0 },
  ];
  const result = checkSize(numstat, new Set(["server/a.ts", "PATCHES.md"]), {});
  assert.deepEqual(result, { status: "pass", lines: 35, upstreamFiles: 1, newFiles: 1, over: [] });
});

test("an oversized patch fails without Size-reason and warns with it", () => {
  const numstat = Array.from({ length: 11 }, (_, i) => ({ file: `f${i}.ts`, added: 1, deleted: 0 }));
  const base = new Set(numstat.map((entry) => entry.file));
  assert.equal(checkSize(numstat, base, {}).status, "fail");
  assert.equal(checkSize([{ file: "x.ts", added: 301, deleted: 0 }], new Set(), {}).status, "fail");
  const excused = checkSize(numstat, base, { "Size-reason": ["one feature"] });
  assert.equal(excused.status, "warn");
  assert.equal(excused.reason, "one feature");
});

test("upstream rules flag internal ids, added comments and files crossing 1,000 lines", () => {
  const result = checkUpstreamRules({
    messages: [PATCH_MESSAGE, "See MAC-400 and UTF-8"],
    addedLines: {
      "a.ts": [{ line: 3, text: "  // why" }, { line: 4, text: "  x = a * b;" }, { line: 5, text: "   * jsdoc" }],
      "PATCHES.md": [{ line: 1, text: "// not code" }],
    },
    lineCounts: { "a.ts": { before: 990, after: 1010 }, "b.ts": { before: 1200, after: 1300 } },
  });
  assert.deepEqual(result.internalRefs, ["MAC-400"]);
  assert.deepEqual(result.comments, [{ file: "a.ts", line: 3 }, { file: "a.ts", line: 5 }]);
  assert.deepEqual(result.over1000.map((entry) => entry.file), ["a.ts"]);
  assert.equal(result.status, "fail");
  assert.equal(checkUpstreamRules({ messages: ["Fix #12"], addedLines: { "a.ts": [{ line: 1, text: "x();" }] }, lineCounts: {} }).status, "pass");
});

test("upstream rules allow the vitest environment line that upstream's own tests start with", () => {
  const result = checkUpstreamRules({
    messages: ["Fix #12"],
    addedLines: { "a.test.tsx": [{ line: 1, text: "// @vitest-environment jsdom" }, { line: 2, text: "// @vitest-environment jsdom, why" }] },
    lineCounts: {},
  });
  assert.deepEqual(result.comments, [{ file: "a.test.tsx", line: 2 }]);
});

test("added lines keep their new line numbers", () => {
  const diff = ["+++ b/a.ts", "@@ -10,0 +11,2 @@", "+one", "+two", "@@ -20 +22 @@", "-old", "+new"].join("\n");
  assert.deepEqual(parseAddedLines(diff), { "a.ts": [{ line: 11, text: "one" }, { line: 12, text: "two" }, { line: 22, text: "new" }] });
});

const LCOV = ["SF:src/a.ts", "DA:1,1", "DA:2,0", "DA:3,4", "end_of_record", "SF:src/b.ts", "DA:1,0", "end_of_record"].join("\n");

test("coverage counts only changed lines that lcov instruments", () => {
  const result = changedLineCoverage({ changedLines: { "src/a.ts": [1, 2, 3, 9], "src/a.test.ts": [1] }, lcov: parseLcov(LCOV), sources: {} });
  assert.deepEqual(result, { covered: 2, total: 3, pct: 66.7, uncovered: { "src/a.ts": [2] }, unloaded: [] });
  assert.equal(coverageStatus(result), "fail");
});

test("a changed file no test loads counts its code lines as uncovered", () => {
  const sources = { "src/c.ts": "export const a = 1;\n\n// note\n}\nrun();" };
  const result = changedLineCoverage({ changedLines: { "src/c.ts": [1, 2, 3, 4, 5] }, lcov: {}, sources });
  assert.deepEqual(result, { covered: 0, total: 2, pct: 0, uncovered: { "src/c.ts": [1, 5] }, unloaded: ["src/c.ts"] });
});

test("a changed continuation line of a multi-line statement takes the statement's hits", () => {
  const sources = {
    "src/h.ts": [
      "export function f(input) {",
      "  const starts = input.status === \"in_review\" &&",
      "    (input.reason === \"a\" || input.reason === \"b\") &&",
      "    input.lost !== true;",
      "  const rows = sql`",
      "    select id",
      "  `;",
      "  return { starts, rows };",
      "}",
      "export function g() {",
      "  const unused = 1 +",
      "    2;",
      "}",
    ].join("\n"),
  };
  const lcov = parseLcov(["SF:src/h.ts", "DA:1,1", "DA:2,3", "DA:5,3", "DA:8,3", "DA:10,1", "DA:11,0", "end_of_record"].join("\n"));
  const result = changedLineCoverage({ changedLines: { "src/h.ts": [3, 4, 6, 12] }, lcov, sources });
  assert.deepEqual(result, { covered: 3, total: 4, pct: 75, uncovered: { "src/h.ts": [12] }, unloaded: [] });
});

test("a line that ends with a template interpolation does not end the statement", () => {
  const sources = {
    "src/q.ts": [
      "export function cond(id, userId) {",
      "  return sql`(${t.companyId} = ${id}",
      "      AND ${activeCondition()}",
      "      AND (",
      "        ${t.userId} = ${userId}",
      "        OR ${t.userId} IS NULL",
      "      ))`;",
      "}",
    ].join("\n"),
  };
  const lcov = parseLcov(["SF:src/q.ts", "DA:1,1", "DA:2,4", "end_of_record"].join("\n"));
  const result = changedLineCoverage({ changedLines: { "src/q.ts": [4, 5, 6] }, lcov, sources });
  assert.deepEqual(result, { covered: 3, total: 3, pct: 100, uncovered: {}, unloaded: [] });
});

test("a line after a finished statement does not take that statement's hits", () => {
  const sources = {
    "src/k.ts": [
      "run();",
      "interface Shape {",
      "  a: number;",
      "}",
      "class A {",
      "  private b = 1;",
      "}",
    ].join("\n"),
  };
  const lcov = parseLcov(["SF:src/k.ts", "DA:1,1", "end_of_record"].join("\n"));
  const result = changedLineCoverage({ changedLines: { "src/k.ts": [2, 3, 6] }, lcov, sources });
  assert.equal(result.total, 0);
});

test("a patch with no executable source lines has no coverage verdict", () => {
  const result = changedLineCoverage({ changedLines: { "doc/a.md": [1] }, lcov: {}, sources: {} });
  assert.equal(coverageStatus(result), "n/a");
});

test("mutate ranges merge consecutive changed source lines", () => {
  assert.deepEqual(mutateRanges({ "src/a.ts": [5, 1, 2, 3, 3], "src/a.test.ts": [1], "README.md": [1] }), ["src/a.ts:1-3", "src/a.ts:5-5"]);
});

test("the mutation score counts only mutants that a test runs", () => {
  const mutant = (status, line) => ({ status, mutatorName: "BooleanLiteral", replacement: "false", location: { start: { line } } });
  const report = { files: { "src/a.ts": { mutants: [mutant("Killed", 1), mutant("Killed", 2), mutant("Timeout", 3), mutant("Survived", 4), mutant("NoCoverage", 5)] } } };
  const result = summarizeMutation(report);
  assert.equal(result.score, 75);
  assert.equal(result.status, "fail");
  assert.deepEqual(result.survivors.map((entry) => [entry.line, entry.status]), [[4, "Survived"], [5, "NoCoverage"]]);
  assert.equal(summarizeMutation({ files: { "src/a.ts": { mutants: [mutant("NoCoverage", 1)] } } }).status, "n/a");
});

test("any new Semgrep finding fails the patch", () => {
  const result = summarizeSemgrep({ results: [{ check_id: "r1", path: "a.ts", start: { line: 3 }, extra: { severity: "WARNING" } }], errors: [] });
  assert.deepEqual(result, { status: "fail", findings: [{ rule: "r1", file: "a.ts", line: 3, severity: "WARNING" }], errors: 0 });
  assert.equal(summarizeSemgrep({ results: [] }).status, "pass");
});

const row = (overrides = {}) => ({
  patchIndex: 1,
  sha: "0123456789abcdef",
  subject: "Fix | thing",
  tests: { status: "pass", testFiles: ["a.test.ts"] },
  size: { status: "pass", lines: 10, upstreamFiles: 1, newFiles: 0, over: [] },
  trailers: { status: "pass", missing: [] },
  rules: { status: "pass", problems: [] },
  coverage: { status: "pass", total: 10, covered: 9, pct: 90 },
  mutation: { status: "pass", score: 100, survived: 0, noCoverage: 0 },
  semgrep: { status: "pass", findings: [] },
  ...overrides,
});

test("a patch with a missing dynamic result is incomplete, a failing gate fails it", () => {
  assert.equal(rowVerdict(row()), "pass");
  assert.equal(rowVerdict(row({ mutation: undefined })), "incomplete");
  assert.equal(rowVerdict(row({ size: { status: "warn", lines: 400, upstreamFiles: 1, newFiles: 0, over: [] } })), "pass");
  assert.equal(rowVerdict(row({ semgrep: { status: "fail", findings: [{}] } })), "fail");
});

test("results are read from one folder per tree, or from the top folder when only one tree ran", () => {
  const write = (dir, tree) => {
    mkdirSync(dir, { recursive: true });
    writeFileSync(path.join(dir, "result.json"), JSON.stringify({ tree }));
  };
  const many = mkdtempSync(path.join(os.tmpdir(), "quality-results-"));
  write(path.join(many, "quality-p1"), "p1");
  write(path.join(many, "quality-p2"), "p2");
  assert.deepEqual(Object.keys(readResults(many)).sort(), ["p1", "p2"]);
  const one = mkdtempSync(path.join(os.tmpdir(), "quality-results-"));
  write(one, "p1");
  assert.deepEqual(Object.keys(readResults(one)), ["p1"]);
});

test("the table has one row per patch and escapes pipes", () => {
  const table = renderQualityTable([row(), row({ patchIndex: 2, trailers: { status: "fail", missing: ["Upstream"] } })]);
  assert.match(table, /\| 1 \| `012345678` Fix \\\| thing \|/);
  assert.match(table, /❌ missing Upstream/);
  assert.equal(table.split("\n").filter((line) => /^\| \d/.test(line)).length, 2);
});

test("the root config's projects list is read", () => {
  const text = `export default defineConfig({ test: { reporters: ["default"], projects: [\n "packages/shared",\n 'server',\n "ui/",\n ], }, });`;
  assert.deepEqual(vitestProjects(text), ["packages/shared", "server", "ui"]);
  assert.deepEqual(vitestProjects("export default {}"), []);
});

test("a file belongs to the nearest project or config directory", () => {
  const projects = ["server", "packages/adapter-utils"];
  const configs = new Set(["packages/paperclip-runner"]);
  assert.equal(owningProject("server/src/services/heartbeat.ts", projects, configs), "server");
  assert.equal(owningProject("packages/adapter-utils/src/a/b.ts", projects, configs), "packages/adapter-utils");
  assert.equal(owningProject("packages/paperclip-runner/src/index.ts", projects, configs), "packages/paperclip-runner");
  assert.equal(owningProject("scripts/release.mjs", projects, configs), null);
});

test("a patch runs its own tests and the tests named after its sources, not every importer", () => {
  const projectOf = (file) => (file.startsWith("server/") ? "server" : file.startsWith("packages/adapter-utils/") ? "packages/adapter-utils" : null);
  const tests = {
    "packages/adapter-utils": ["packages/adapter-utils/src/sandbox-callback-bridge.test.ts", "packages/adapter-utils/src/other.test.ts"],
    server: ["server/src/__tests__/heartbeat.ssh.test.ts", "server/src/__tests__/heartbeat-run-completion.test.ts", "server/src/__tests__/issues.test.ts"],
  };
  const groups = selectTestGroups({
    sources: ["packages/adapter-utils/src/sandbox-callback-bridge.ts", "server/src/services/heartbeat.ts", "scripts/x.mjs"],
    changedTests: ["server/src/__tests__/issues.test.ts"],
    projectOf,
    testFilesIn: (dir) => tests[dir] ?? [],
  });
  assert.deepEqual(groups, {
    server: ["server/src/__tests__/heartbeat.ssh.test.ts", "server/src/__tests__/issues.test.ts"],
    "packages/adapter-utils": ["packages/adapter-utils/src/sandbox-callback-bridge.test.ts"],
  });
});

test("the gate config keeps the project's config and narrows the tests", () => {
  const text = gateVitestConfig({ hasBaseConfig: true, tests: ["server/src/__tests__/a.test.ts"], dir: "server", root: "/w/server" });
  assert.match(text, /^import base from "\.\/vitest\.config\.ts";/);
  assert.match(text, /root: "\/w\/server"/);
  assert.match(text, /include: \["src\/__tests__\/a\.test\.ts"\]/);
  assert.match(text, /allowExternal: true/);
  assert.match(gateVitestConfig({ hasBaseConfig: false, tests: [], dir: "x", root: "/w/x" }), /^const base = \{\};/);
});

test("lcov from project runs is rebased to the repo and merged", () => {
  const server = rebaseLcov(parseLcov("SF:src/a.ts\nDA:1,0\nDA:2,1\nend_of_record\nSF:../packages/shared/src/b.ts\nDA:3,0\nend_of_record\n"), "server");
  assert.deepEqual(Object.keys(server).sort(), ["packages/shared/src/b.ts", "server/src/a.ts"]);
  const shared = rebaseLcov(parseLcov("SF:src/b.ts\nDA:3,2\nend_of_record\n"), "packages/shared");
  const merged = mergeLcov(server, shared);
  assert.equal(merged["packages/shared/src/b.ts"].get(3), 2);
  assert.equal(merged["server/src/a.ts"].get(1), 0);
});

test("a mutant killed in any project run counts as killed", () => {
  const mutant = (status) => ({ status, mutatorName: "BooleanLiteral", replacement: "false", location: { start: { line: 4, column: 2 } } });
  const merged = mergeMutationReports([
    { files: { "a.ts": { mutants: [mutant("NoCoverage"), { ...mutant("Survived"), location: { start: { line: 9, column: 1 } } }] } } },
    { files: { "a.ts": { mutants: [mutant("Killed")] } } },
  ]);
  const summary = summarizeMutation(merged);
  assert.equal(summary.killed, 1);
  assert.equal(summary.survived, 1);
  assert.equal(summary.noCoverage, 0);
});

test("type declarations in a file no test loaded are not counted as code", () => {
  const sources = {
    "src/types.ts": [
      "import type { A } from \"./a\";",
      "export interface Target {",
      "  forge: A;",
      "  pr: number;",
      "}",
      "export type State =",
      "  | \"open\"",
      "  | \"closed\";",
      "export const LIMIT = 3;",
      "type Inline = { a: number };",
    ].join("\n"),
  };
  const result = changedLineCoverage({ changedLines: { "src/types.ts": [1, 2, 3, 4, 6, 7, 8, 9, 10] }, lcov: {}, sources });
  assert.deepEqual(result.uncovered, { "src/types.ts": [9] });
  assert.equal(result.total, 1);
});

test("type-only lines include nested object types and stop at the declaration's end", () => {
  const imports = ["import type {", "  A,", "  B,", "} from \"./a\";", "run();"].join("\n");
  assert.deepEqual([...typeOnlyLines(imports)].sort(), [1, 2, 3, 4]);
  const union = ["export type E =", "  | {", "    kind: \"a\";", "  }", "  | {", "    kind: \"b\";", "  };", "run();"].join("\n");
  assert.deepEqual([...typeOnlyLines(union)].sort(), [1, 2, 3, 4, 5, 6, 7]);
  const text = ["export interface P {", "  snap?: Record<string, { head: string }> | null;", "}", "const x = 1;"].join("\n");
  assert.deepEqual([...typeOnlyLines(text)].sort(), [1, 2, 3]);
});

test("node:test files are told apart from vitest files", () => {
  assert.equal(isNodeTestFile('import { test } from "node:test";'), true);
  assert.equal(isNodeTestFile("const { test } = require('node:test');"), true);
  assert.equal(isNodeTestFile('import { test } from "vitest";'), false);
});

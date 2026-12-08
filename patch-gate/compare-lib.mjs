// Compares lane results of each patch prefix against the base tag.
//
// The rule: a check regresses only when it passes on base and fails with the
// patches. Failures upstream already has on base are never ours.

export const REPORT_SCHEMA = "patch-gate.report@1";

// file:<framework>|<path> and test:<framework>|<path>|<name> name a file.
export function checkFile(id) {
  if (!id.startsWith("file:") && !id.startsWith("test:")) return null;
  return id.split("|")[1] ?? null;
}

const findingKey = (finding) => `${finding.check}|${finding.file}|${finding.message}`;

function countFindings(findings = []) {
  const counts = new Map();
  for (const finding of findings) counts.set(findingKey(finding), (counts.get(findingKey(finding)) ?? 0) + 1);
  return counts;
}

export const regressionKey = (regression) => `${regression.lane}|${regression.kind}|${regression.id}`;

// Compares one lane of one tree with the same lane on base.
export function compareLane(base, tree, { changedFiles, changedLines }) {
  const touched = new Set(changedFiles);
  const regressions = [];
  const unverified = [];
  const notRun = [];
  let failingOnBoth = 0;
  const lane = tree.lane;

  const ids = new Set([...Object.keys(base.checks), ...Object.keys(tree.checks)]);
  for (const id of [...ids].sort()) {
    const before = base.checks[id];
    const after = tree.checks[id];
    const file = checkFile(id);
    if (after === "failed" && before === "failed") failingOnBoth += 1;
    else if (after === "failed" && before === "passed") {
      regressions.push({ lane, kind: "check", id, file, base: "passed", tree: "failed" });
    } else if (after === "failed" && before === undefined) {
      // New with our patches, or not reached on base. If the patches touch the
      // file, the failure is ours. Otherwise there is nothing to compare with.
      if (file && touched.has(file)) regressions.push({ lane, kind: "check", id, file, base: "absent", tree: "failed" });
      else unverified.push({ lane, id, file });
    } else if (before === "passed" && after === undefined) {
      notRun.push({ lane, id, file });
    }
  }

  const baseCounts = countFindings(base.findings);
  const seen = new Map();
  for (const finding of tree.findings ?? []) {
    const key = findingKey(finding);
    const count = (seen.get(key) ?? 0) + 1;
    seen.set(key, count);
    if (count <= (baseCounts.get(key) ?? 0)) continue;
    // A new type error always counts: tsc reports it wherever the cause is.
    // A new policy finding counts on lines our patches changed, or when the
    // check was clean on base.
    // A finding without a line number is on our lines when we touched its file.
    const onOurLines =
      finding.line === null ? touched.has(finding.file) : (changedLines[finding.file] ?? []).includes(finding.line);
    const cleanOnBase = base.checks[finding.check] === "passed";
    if (finding.check === "typecheck" || onOurLines || cleanOnBase) {
      regressions.push({
        lane,
        kind: "finding",
        id: key,
        check: finding.check,
        file: finding.file,
        line: finding.line,
        message: finding.message,
      });
    }
  }
  return { regressions, unverified, notRun, failingOnBoth };
}

// How many times the confirm job reruns a lane that shows a new failure.
export const CONFIRM_ATTEMPTS = 2;
// GitHub allows 256 jobs in one matrix.
export const CONFIRM_MAX_JOBS = 256;

const isLaneCheck = (regression) => regression.kind === "check" && regression.id.startsWith("lane:");

// Decides whether a candidate regression is real, from the reruns of its lane
// on the tree where it first appeared. Tests, test files, policy steps and
// typecheck tasks are real only when they fail again in every rerun. A lane
// exit code is real when a real test in that lane explains it, or when every
// rerun fails with no new test failure to explain it (a crash).
function judge(regression, attempts, { base, confirmedInLane }) {
  if (attempts.length < CONFIRM_ATTEMPTS) return { verdict: "unconfirmed", attempts: attempts.map(() => "missing") };
  if (!isLaneCheck(regression)) {
    const seen = attempts.map((attempt) => attempt.checks[regression.id] ?? "absent");
    return { verdict: seen.every((state) => state === "failed") ? "confirmed" : "flaky", attempts: seen };
  }
  const seen = attempts.map((attempt) => attempt.checks[regression.id] ?? "absent");
  if (confirmedInLane) return { verdict: "confirmed", attempts: seen };
  const newTestFailure = (attempt) =>
    Object.entries(attempt.checks).some(
      ([id, state]) => !id.startsWith("lane:") && state === "failed" && base.checks[id] !== "failed",
    );
  const crash = seen.every((state) => state === "failed") && !attempts.some(newTestFailure);
  return { verdict: crash ? "confirmed" : "flaky", attempts: seen };
}

// results: { [treeId]: { [laneId]: laneResult } }
// confirmations: { [treeId]: { [laneId]: laneResult[] } } holds the reruns.
// Without confirmations, every candidate regression counts and the report
// lists in `toConfirm` the lanes to rerun. With them, a candidate that does
// not fail again in every rerun is moved to `flaky` and does not count.
export function compareStack({ plan, results, lanes, baseFromCache = false, confirmations = null }) {
  const baseTree = plan.trees.find((tree) => tree.kind === "base");
  const prefixes = plan.trees.filter((tree) => tree.kind === "prefix");
  const baseResults = results[baseTree.id] ?? {};
  const incomplete = [];

  const raw = prefixes.map((tree) => {
    const treeResults = results[tree.id] ?? {};
    const part = { regressions: [], unverified: [], notRun: [], failingOnBoth: 0, checks: 0, missing: [] };
    for (const lane of lanes) {
      const base = baseResults[lane];
      const result = treeResults[lane];
      if (!base) part.missing.push(`base/${lane}`);
      if (!result) part.missing.push(`${tree.id}/${lane}`);
      if (!base || !result) continue;
      part.checks += Object.keys(result.checks).length;
      const lanePart = compareLane(base, result, tree);
      part.regressions.push(...lanePart.regressions);
      part.unverified.push(...lanePart.unverified);
      part.notRun.push(...lanePart.notRun);
      part.failingOnBoth += lanePart.failingOnBoth;
    }
    incomplete.push(...part.missing.filter((item) => !incomplete.includes(item)));
    return part;
  });

  // A regression's origin is the tree where it appeared after being absent on
  // the tree before. Reruns happen on the origin tree only.
  const origins = [];
  raw.forEach((part, index) => {
    const before = origins[index - 1] ?? new Map();
    origins.push(new Map(part.regressions.map((r) => [regressionKey(r), before.get(regressionKey(r)) ?? index])));
  });

  const toConfirm = [];
  const wanted = new Set();
  raw.forEach((part, index) => {
    for (const regression of part.regressions) {
      // Type errors and policy findings come from static checks: no reruns.
      if (regression.kind !== "check" || origins[index].get(regressionKey(regression)) !== index) continue;
      const tree = prefixes[index];
      const pair = `${tree.id}/${regression.lane}`;
      if (wanted.has(pair)) continue;
      wanted.add(pair);
      toConfirm.push({ tree: tree.id, sha: tree.sha, lane: regression.lane });
    }
  });

  // verdicts: "<origin index>|<key>" -> judge result
  const verdicts = new Map();
  if (confirmations) {
    raw.forEach((part, index) => {
      const tree = prefixes[index];
      const own = part.regressions.filter(
        (r) => r.kind === "check" && origins[index].get(regressionKey(r)) === index,
      );
      const byLane = new Map();
      for (const r of own) byLane.set(r.lane, [...(byLane.get(r.lane) ?? []), r]);
      for (const [lane, candidates] of byLane) {
        const attempts = confirmations[tree.id]?.[lane] ?? [];
        if (attempts.length < CONFIRM_ATTEMPTS) incomplete.push(`confirm/${tree.id}/${lane}`);
        let confirmedInLane = false;
        for (const r of candidates.filter((c) => !isLaneCheck(c))) {
          const result = judge(r, attempts, { base: baseResults[lane] });
          verdicts.set(`${index}|${regressionKey(r)}`, result);
          if (result.verdict !== "flaky") confirmedInLane = true;
        }
        for (const r of candidates.filter(isLaneCheck)) {
          verdicts.set(`${index}|${regressionKey(r)}`, judge(r, attempts, { base: baseResults[lane], confirmedInLane }));
        }
      }
    });
  }

  const trees = [];
  let previous = new Map();
  raw.forEach((part, index) => {
    const tree = prefixes[index];
    const regressions = [];
    const flaky = [];
    for (const regression of part.regressions) {
      const origin = origins[index].get(regressionKey(regression));
      const judged = verdicts.get(`${origin}|${regressionKey(regression)}`);
      if (judged?.verdict === "flaky") {
        if (origin === index) flaky.push({ ...regression, attempts: judged.attempts });
        continue;
      }
      regressions.push(judged ? { ...regression, confirm: judged.verdict, attempts: judged.attempts } : regression);
    }
    const current = new Map(regressions.map((regression) => [regressionKey(regression), regression]));
    const introduced = [...current.keys()].filter((key) => !previous.has(key)).map((key) => current.get(key));
    const cleared = [...previous.keys()].filter((key) => !current.has(key)).map((key) => previous.get(key));
    previous = current;

    trees.push({
      id: tree.id,
      sha: tree.sha,
      patchIndex: tree.patchIndex,
      subject: tree.subject,
      label: tree.label,
      whole: Boolean(tree.whole),
      status: part.missing.length > 0 ? "incomplete" : regressions.length > 0 ? "regressed" : "pass",
      checks: part.checks,
      failingOnBoth: part.failingOnBoth,
      regressions,
      introduced,
      cleared,
      flaky,
      unverified: part.unverified,
      notRun: part.notRun,
      missing: part.missing,
    });
  });

  const regressed = trees.filter((tree) => tree.regressions.length > 0);
  return {
    schema: REPORT_SCHEMA,
    ok: regressed.length === 0 && incomplete.length === 0,
    verdict: regressed.length > 0 ? "regressed" : incomplete.length > 0 ? "incomplete" : "pass",
    confirmed: Boolean(confirmations),
    stack: plan.stack,
    stackSha: plan.stackSha,
    baseRef: plan.baseRef,
    baseSha: plan.baseSha,
    baseFromCache,
    lanes,
    trees,
    // The patches that introduced at least one regression, oldest first.
    culprits: trees
      .filter((tree) => tree.introduced.length > 0)
      .map((tree) => ({ patchIndex: tree.patchIndex, sha: tree.sha, subject: tree.subject, introduced: tree.introduced.length })),
    toConfirm,
    incomplete,
  };
}

const short = (sha) => sha.slice(0, 9);
const code = (text) => `\`${String(text).replaceAll("`", "'")}\``;

function describe(regression) {
  if (regression.kind === "finding") {
    const where = regression.line === null ? regression.file : `${regression.file}:${regression.line}`;
    return `${regression.lane}: new finding ${code(where)} ${code(regression.message)}`;
  }
  const what = regression.id.replace(/^(test|file):[^|]*\|/, "$1 ").replaceAll("|", " › ");
  return `${regression.lane}: ${code(what)} ${regression.base} on base, ${regression.tree} with patches`;
}

const reruns = (regression) => (regression.attempts ? `; reruns: ${regression.attempts.join(", ")}` : "");

export function renderSummary(report, { skipped = [], runUrl } = {}) {
  const out = [];
  const icon = { pass: "✅", regressed: "❌", incomplete: "⚠️" };
  out.push(`## Patch gate: ${icon[report.verdict]} ${report.verdict}`);
  out.push("");
  out.push(
    `${code(report.stack)} (${code(short(report.stackSha))}) on ${code(report.baseRef)} (${code(short(report.baseSha))}). ` +
      `Base results ${report.baseFromCache ? "from cache" : "from this run"}. ${report.lanes.length} lanes per tree.`,
  );
  out.push("");
  if (report.culprits.length > 0) {
    out.push("**Regressions introduced by:**");
    for (const culprit of report.culprits) {
      out.push(`- patch ${culprit.patchIndex} ${code(short(culprit.sha))} ${culprit.subject}: ${culprit.introduced}`);
    }
    out.push("");
  }
  out.push("| Tree | Commit | Patch | Result | Regressions (new here) | Failing on base too | Unverified | Not run |");
  out.push("| --- | --- | --- | --- | --- | --- | --- | --- |");
  for (const tree of report.trees) {
    out.push(
      `| ${tree.label} | ${code(short(tree.sha))} | ${tree.subject} | ${icon[tree.status]} ${tree.status} | ` +
        `${tree.regressions.length} (${tree.introduced.length}) | ${tree.failingOnBoth} | ${tree.unverified.length} | ${tree.notRun.length} |`,
    );
  }
  out.push("");
  for (const tree of report.trees) {
    const flaky = tree.flaky ?? [];
    if (tree.introduced.length === 0 && tree.cleared.length === 0 && flaky.length === 0) continue;
    out.push(`### Patch ${tree.patchIndex}: ${tree.subject}`);
    for (const regression of tree.introduced.slice(0, 40)) out.push(`- ❌ ${describe(regression)}${reruns(regression)}`);
    if (tree.introduced.length > 40) out.push(`- … and ${tree.introduced.length - 40} more (see the JSON report)`);
    for (const regression of tree.cleared.slice(0, 20)) out.push(`- ↩️ cleared here: ${describe(regression)}`);
    for (const regression of flaky.slice(0, 20)) out.push(`- 🎲 flaky, not counted: ${describe(regression)}${reruns(regression)}`);
    if (flaky.length > 20) out.push(`- … and ${flaky.length - 20} more flaky (see the JSON report)`);
    out.push("");
  }
  if (report.incomplete.length > 0) {
    out.push(`**Missing lane results:** ${report.incomplete.map(code).join(", ")}`);
    out.push("");
  }
  const tip = report.trees.at(-1);
  if (tip && tip.unverified.length > 0) {
    out.push("<details><summary>Unverified failures on the whole stack (failing, not reached on base, file not touched by the patches)</summary>");
    out.push("");
    for (const item of tip.unverified.slice(0, 50)) out.push(`- ${item.lane}: ${code(item.id)}`);
    out.push("</details>");
    out.push("");
  }
  if (skipped.length > 0) {
    out.push("<details><summary>Upstream checks this gate does not run</summary>");
    out.push("");
    for (const item of skipped) out.push(`- ${item.what}: ${item.why}`);
    out.push("</details>");
    out.push("");
  }
  out.push(
    "Fails only on a check that passes on base and fails with the patches" +
      (report.confirmed ? `, and fails again in each of ${CONFIRM_ATTEMPTS} reruns of its lane. ` : ". ") +
      "Report: `patch-gate-report.json`.",
  );
  if (runUrl) out.push(`Run: ${runUrl}`);
  return `${out.join("\n")}\n`;
}

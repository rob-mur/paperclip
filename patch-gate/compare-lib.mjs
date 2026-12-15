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

// Upstream splits some suites into shards by test file ("server-3of8"). A
// patch that adds or removes a test file moves other files to another shard,
// so tests are compared across all shards of a suite: the lane group.
export const laneGroup = (laneId) => laneId.replace(/-\d+of\d+$/, "");

export const regressionKey = (regression) => `${laneGroup(regression.lane)}|${regression.kind}|${regression.id}`;

// Merges the results of the lanes of one group into one result. `laneOf`
// records the lane each check ran in (the failing one, if it failed in one).
export function mergeLanes(results) {
  const merged = { lane: results[0]?.lane ?? null, checks: {}, findings: [], laneOf: {} };
  for (const result of results) {
    for (const [id, state] of Object.entries(result.checks)) {
      if (merged.checks[id] === "failed") continue;
      merged.checks[id] = state;
      merged.laneOf[id] = result.lane;
    }
    merged.findings.push(...(result.findings ?? []));
  }
  return merged;
}

// Compares one lane (or one merged lane group) of one tree with the same lane
// (or group) on base.
export function compareLane(base, tree, { changedFiles, changedLines }) {
  const touched = new Set(changedFiles);
  const regressions = [];
  const unverified = [];
  const notRun = [];
  let failingOnBoth = 0;
  const lane = tree.lane;
  const laneFor = (result, id) => result.laneOf?.[id] ?? result.lane;

  const ids = new Set([...Object.keys(base.checks), ...Object.keys(tree.checks)]);
  for (const id of [...ids].sort()) {
    const before = base.checks[id];
    const after = tree.checks[id];
    const file = checkFile(id);
    if (after === "failed" && before === "failed") failingOnBoth += 1;
    else if (after === "failed" && before === "passed") {
      regressions.push({ lane: laneFor(tree, id), kind: "check", id, file, base: "passed", tree: "failed" });
    } else if (after === "failed" && before === undefined) {
      // New with our patches, or not reached on base. If the patches touch the
      // file, the failure is ours. Otherwise there is nothing to compare with.
      if (file && touched.has(file)) regressions.push({ lane: laneFor(tree, id), kind: "check", id, file, base: "absent", tree: "failed" });
      else unverified.push({ lane: laneFor(tree, id), id, file });
    } else if (before === "passed" && after === undefined) {
      notRun.push({ lane: laneFor(base, id), id, file });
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

const laneOf = (regressions) => [...new Set(regressions.map((r) => r.lane))];

// The vitest files a lane result ran.
const filesRan = (result) => Object.keys(result?.checks ?? {}).filter((id) => id.startsWith("file:")).sort();
const sameFiles = (a, b) => {
  const left = filesRan(a);
  const right = filesRan(b);
  return left.length === right.length && left.every((file, index) => file === right[index]);
};

function emptyPart() {
  return { regressions: [], unverified: [], notRun: [], failingOnBoth: 0, checks: 0, missing: [] };
}

function addLane(part, lanePart, laneResults) {
  for (const result of laneResults) part.checks += Object.keys(result.checks).length;
  part.regressions.push(...lanePart.regressions);
  part.unverified.push(...lanePart.unverified);
  part.notRun.push(...lanePart.notRun);
  part.failingOnBoth += lanePart.failingOnBoth;
}

// The gate runs in three phases, so a green stack costs one job per lane:
//
//   "triage": every lane ran on base and on the whole stack. Each lane with a
//     new failing check on the whole stack goes in `toConfirm`, to be rerun
//     CONFIRM_ATTEMPTS times on the whole stack.
//     A lane in `partitionLanes` whose failing test sits in a file the patches
//     do not touch, and which ran another set of files on the stack than on
//     base, also goes in `toConfirm` for base, with `filesFrom`: rerun it on
//     base with the files the stack ran in that lane (MAC-1403).
//   "bisect": the reruns are in `confirmations`. A candidate that does not fail
//     again in every rerun is flaky and does not count. One that also fails in
//     a base rerun with the stack's files is caused by its shard neighbours,
//     not by the patches, and does not count either. Each lane with a real
//     regression goes in `toBisect`, to be run once on every other prefix.
//   "final": the prefix results are in `results`. For each regression, the
//     patch that introduced it is the first prefix where it appears.
//
// results: { [treeId]: { [laneId]: laneResult } }
// confirmations: { [treeId]: { [laneId]: laneResult[] } } holds the reruns;
//   the base reruns with the stack's files are under the base tree id.
// partitionLanes: the lanes that can run on base with another tree's files.
export function compareStack({
  plan,
  results,
  lanes,
  partitionLanes = [],
  baseFromCache = false,
  confirmations = null,
  phase = "final",
}) {
  const baseTree = plan.trees.find((tree) => tree.kind === "base");
  const prefixes = plan.trees.filter((tree) => tree.kind === "prefix");
  const whole = prefixes.find((tree) => tree.whole) ?? prefixes.at(-1);
  const baseResults = results[baseTree.id] ?? {};
  const groups = [...new Set(lanes.map(laneGroup))];
  const lanesIn = (group) => lanes.filter((lane) => laneGroup(lane) === group);
  const baseGroup = new Map(
    groups.map((group) => [group, mergeLanes(lanesIn(group).map((lane) => baseResults[lane]).filter(Boolean))]),
  );
  const incomplete = [];
  const addIncomplete = (item) => {
    if (!incomplete.includes(item)) incomplete.push(item);
  };

  // Compares one group of lanes of a tree with base. A group with a missing
  // lane result on either side is not compared, and the gate is incomplete.
  const compareGroup = (part, tree, group) => {
    const missing = [];
    const treeResults = [];
    for (const lane of lanesIn(group)) {
      if (!baseResults[lane]) missing.push(`base/${lane}`);
      const result = results[tree.id]?.[lane];
      if (result) treeResults.push(result);
      else missing.push(`${tree.id}/${lane}`);
    }
    part.missing.push(...missing.filter((item) => !part.missing.includes(item)));
    if (missing.length > 0) return 0;
    addLane(part, compareLane(baseGroup.get(group), mergeLanes(treeResults), tree), treeResults);
    return treeResults.length;
  };

  // 1. Every lane: the whole stack against base.
  const wholePart = emptyPart();
  for (const group of groups) compareGroup(wholePart, whole, group);
  wholePart.missing.forEach(addIncomplete);

  // 2. Reruns. Type errors and policy findings come from static checks: no reruns.
  const confirmLanes = laneOf(wholePart.regressions.filter((r) => r.kind === "check"));
  const toConfirm = confirmLanes.map((lane) => ({ tree: whole.id, sha: whole.sha, lane }));
  // A test in a file the patches do not touch can fail only because the
  // stack's shard runs other files beside it. Base reruns that lane with the
  // stack's files, so both sides run the test with the same neighbours.
  const wholeTouched = new Set(whole.changedFiles ?? []);
  const neighbourSuspects = (lane) =>
    wholePart.regressions.filter(
      (r) => r.kind === "check" && r.lane === lane && !isLaneCheck(r) && r.base === "passed" && !wholeTouched.has(r.file),
    );
  const partitionConfirm = confirmLanes.filter(
    (lane) =>
      partitionLanes.includes(lane) &&
      neighbourSuspects(lane).length > 0 &&
      !sameFiles(baseResults[lane], results[whole.id]?.[lane]),
  );
  toConfirm.push(...partitionConfirm.map((lane) => ({ tree: baseTree.id, sha: baseTree.sha, lane, filesFrom: whole.id })));

  const verdicts = new Map();
  if (phase !== "triage") {
    for (const lane of confirmLanes) {
      const attempts = confirmations?.[whole.id]?.[lane] ?? [];
      if (attempts.length < CONFIRM_ATTEMPTS) addIncomplete(`confirm/${whole.id}/${lane}`);
      const candidates = wholePart.regressions.filter((r) => r.kind === "check" && r.lane === lane);
      const onBase = partitionConfirm.includes(lane) ? (confirmations?.[baseTree.id]?.[lane] ?? []) : null;
      if (onBase && onBase.length < CONFIRM_ATTEMPTS) addIncomplete(`confirm/${baseTree.id}/${lane}`);
      const suspects = new Set(neighbourSuspects(lane).map(regressionKey));
      let confirmedInLane = false;
      for (const r of candidates.filter((c) => !isLaneCheck(c))) {
        let judged = judge(r, attempts, { base: baseGroup.get(laneGroup(lane)) });
        if (judged.verdict === "confirmed" && onBase && suspects.has(regressionKey(r))) {
          const baseAttempts = onBase.map((attempt) => attempt.checks[r.id] ?? "absent");
          if (baseAttempts.includes("failed")) judged = { ...judged, verdict: "partition", baseAttempts };
        }
        verdicts.set(regressionKey(r), judged);
        if (judged.verdict !== "flaky" && judged.verdict !== "partition") confirmedInLane = true;
      }
      for (const r of candidates.filter(isLaneCheck)) {
        verdicts.set(regressionKey(r), judge(r, attempts, { base: baseGroup.get(laneGroup(lane)), confirmedInLane }));
      }
    }
  }
  const judgedRegressions = [];
  const wholeFlaky = [];
  const wholePartition = [];
  for (const regression of wholePart.regressions) {
    const judged = verdicts.get(regressionKey(regression));
    if (judged?.verdict === "flaky") wholeFlaky.push({ ...regression, attempts: judged.attempts });
    else if (judged?.verdict === "partition") {
      wholePartition.push({ ...regression, attempts: judged.attempts, baseAttempts: judged.baseAttempts });
    } else judgedRegressions.push(judged ? { ...regression, confirm: judged.verdict, attempts: judged.attempts } : regression);
  }
  // A lane exit code counts on its own only when the lane crashed: no real
  // test or finding in its group explains it. An explained exit code is not
  // attributed, because the failing test can sit in another shard on an
  // earlier prefix.
  const explainedGroups = new Set(judgedRegressions.filter((r) => !isLaneCheck(r)).map((r) => laneGroup(r.lane)));
  const wholeRegressions = judgedRegressions.filter((r) => !isLaneCheck(r) || !explainedGroups.has(laneGroup(r.lane)));

  // 3. Bisect: every lane of each group with a regression on the whole stack,
  // on every other prefix. A failing test can sit in another shard there.
  const wholeKeys = new Set(wholeRegressions.map(regressionKey));
  const bisectGroups = phase === "triage" ? [] : [...new Set(wholeRegressions.map((r) => laneGroup(r.lane)))];
  const bisectLanes = bisectGroups.flatMap(lanesIn);
  const earlier = prefixes.filter((tree) => tree !== whole);
  const toBisect = earlier.flatMap((tree) => bisectLanes.map((lane) => ({ tree: tree.id, sha: tree.sha, lane })));

  const trees = [];
  let previous = new Map();
  for (const tree of prefixes) {
    let part;
    let regressions;
    let flaky = [];
    let partition = [];
    let lanesRun;
    if (tree === whole) {
      part = wholePart;
      regressions = wholeRegressions;
      flaky = wholeFlaky;
      partition = wholePartition;
      lanesRun = lanes.length;
    } else {
      part = emptyPart();
      lanesRun = 0;
      for (const group of phase === "final" ? bisectGroups : []) lanesRun += compareGroup(part, tree, group);
      part.missing.forEach(addIncomplete);
      // Only the regressions that survive to the whole stack are attributed.
      // A failure seen here and gone by the whole stack is noise or was fixed
      // by a later patch; the gate judges the stack we ship. The only lane
      // exit codes left on the whole stack are crashes.
      regressions = part.regressions.filter((r) => wholeKeys.has(regressionKey(r)));
    }

    const current = new Map(regressions.map((regression) => [regressionKey(regression), regression]));
    const introduced = [...current.keys()].filter((key) => !previous.has(key)).map((key) => current.get(key));
    const cleared = [...previous.keys()].filter((key) => !current.has(key)).map((key) => previous.get(key));
    previous = current;

    let status;
    if (part.missing.length > 0) status = "incomplete";
    else if (regressions.length > 0) status = "regressed";
    else if (lanesRun === 0) status = "not-run";
    else status = "pass";

    trees.push({
      id: tree.id,
      sha: tree.sha,
      patchIndex: tree.patchIndex,
      subject: tree.subject,
      label: tree.label,
      whole: tree === whole,
      status,
      lanesRun,
      checks: part.checks,
      failingOnBoth: part.failingOnBoth,
      regressions,
      introduced,
      cleared,
      flaky,
      partition,
      unverified: part.unverified,
      notRun: part.notRun,
      missing: part.missing,
    });
  }

  const regressed = trees.filter((tree) => tree.regressions.length > 0);
  return {
    schema: REPORT_SCHEMA,
    phase,
    ok: regressed.length === 0 && incomplete.length === 0,
    verdict: regressed.length > 0 ? "regressed" : incomplete.length > 0 ? "incomplete" : "pass",
    confirmed: phase !== "triage",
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
    toBisect,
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
  const icon = { pass: "✅", regressed: "❌", incomplete: "⚠️", "not-run": "➖" };
  out.push(`## Patch gate: ${icon[report.verdict]} ${report.verdict}`);
  out.push("");
  out.push(
    `${code(report.stack)} (${code(short(report.stackSha))}) on ${code(report.baseRef)} (${code(short(report.baseSha))}). ` +
      `Base results ${report.baseFromCache ? "from cache" : "from this run"}. ${report.lanes.length} lanes on base and on the whole stack; ` +
      "earlier prefixes run only the lanes that regress on the whole stack, to find the patch.",
  );
  out.push("");
  if (report.culprits.length > 0) {
    out.push("**Regressions introduced by:**");
    for (const culprit of report.culprits) {
      out.push(`- patch ${culprit.patchIndex} ${code(short(culprit.sha))} ${culprit.subject}: ${culprit.introduced}`);
    }
    out.push("");
  }
  out.push("| Tree | Commit | Patch | Lanes run | Result | Regressions (new here) | Failing on base too | Unverified | Not run |");
  out.push("| --- | --- | --- | --- | --- | --- | --- | --- | --- |");
  for (const tree of report.trees) {
    out.push(
      `| ${tree.label} | ${code(short(tree.sha))} | ${tree.subject} | ${tree.lanesRun} | ${icon[tree.status]} ${tree.status} | ` +
        `${tree.regressions.length} (${tree.introduced.length}) | ${tree.failingOnBoth} | ${tree.unverified.length} | ${tree.notRun.length} |`,
    );
  }
  out.push("");
  for (const tree of report.trees) {
    const flaky = tree.flaky ?? [];
    const partition = tree.partition ?? [];
    if (tree.introduced.length === 0 && tree.cleared.length === 0 && flaky.length === 0 && partition.length === 0) continue;
    out.push(`### Patch ${tree.patchIndex}: ${tree.subject}`);
    for (const regression of tree.introduced.slice(0, 40)) out.push(`- ❌ ${describe(regression)}${reruns(regression)}`);
    if (tree.introduced.length > 40) out.push(`- … and ${tree.introduced.length - 40} more (see the JSON report)`);
    for (const regression of tree.cleared.slice(0, 20)) out.push(`- ↩️ cleared here: ${describe(regression)}`);
    for (const regression of flaky.slice(0, 20)) out.push(`- 🎲 flaky, not counted: ${describe(regression)}${reruns(regression)}`);
    if (flaky.length > 20) out.push(`- … and ${flaky.length - 20} more flaky (see the JSON report)`);
    for (const regression of partition.slice(0, 20)) {
      out.push(
        `- 🔀 fails on base too with the same shard files, not counted: ${describe(regression)}${reruns(regression)}; ` +
          `base reruns: ${regression.baseAttempts.join(", ")}`,
      );
    }
    if (partition.length > 20) out.push(`- … and ${partition.length - 20} more (see the JSON report)`);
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
      (report.confirmed
        ? `, and fails again in each of ${CONFIRM_ATTEMPTS} reruns of its lane on the whole stack. ` +
          "A test in a file the patches do not touch must also pass on base with the stack's files for its shard. "
        : ". ") +
      "Report: `patch-gate-report.json`.",
  );
  if (runUrl) out.push(`Run: ${runUrl}`);
  return `${out.join("\n")}\n`;
}

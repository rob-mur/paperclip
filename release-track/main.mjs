// The main track: the same replay and gate as the release track, onto the tip
// of upstream's default branch instead of a stable tag. It publishes a build
// that the server does not use, and gives early warning of a patch that
// upstream work is about to break. See README.md, "Main track".

import { findBreakingUpstream, replay, runCheck } from "./lib.mjs";

const CANARY_TAG = /^canary\/v(\d+)\.(\d+)\.(\d+)-canary\.(\d+)$/;

// The upstream version the branch tip is heading for: the version of the
// newest canary tag in its history. Without one, a date version for `now`.
export function mainVersion(canaryTags, now = new Date()) {
  const parsed = canaryTags
    .map((tag) => CANARY_TAG.exec(tag)?.slice(1).map(Number))
    .filter(Boolean)
    .sort((a, b) => a.reduce((diff, value, i) => diff || value - b[i], 0));
  const newest = parsed.at(-1);
  if (newest) return `v${newest.slice(0, 3).join(".")}`;
  const month = String(now.getUTCMonth() + 1).padStart(2, "0");
  const day = String(now.getUTCDate()).padStart(2, "0");
  return `v${now.getUTCFullYear()}.${month}${day}.0`;
}

// v<version>-main.<short upstream sha>-rob.<n>, n one above the tags already
// cut for that upstream commit.
export function nextMainTag(tags, version, upstreamSha) {
  const prefix = `${version}-main.${upstreamSha.slice(0, 7)}-rob.`;
  const used = tags.filter((tag) => tag.startsWith(prefix)).map((tag) => Number(tag.slice(prefix.length))).filter(Number.isInteger);
  return `${prefix}${used.length ? Math.max(...used) + 1 : 1}`;
}

// The annotation of a main tag records what it was built from, so the next
// run can tell whether anything changed.
export function mainTagMessage({ tag, upstream, stack, runUrl }) {
  return `${tag}: rob/patches on upstream ${upstream.slice(0, 10)} (main track, ${runUrl})\n\nUpstream-commit: ${upstream}\nStack: ${stack}\n`;
}

export function readMainTagMessage(message) {
  const field = (name) => new RegExp(`^${name}: ([0-9a-f]{40})$`, "m").exec(message)?.[1] ?? null;
  return { upstream: field("Upstream-commit"), stack: field("Stack") };
}

// The removal checks the main track runs: only the `ancestor` ones, against
// the upstream commit. A patch whose upstream commit is already there comes
// out of the main build, as the release track will drop it from the first
// tag that has the commit, so the main build is what that release will be.
// `test` and `manual` checks stay with the release track.
export function mainChecks({ git, entries, upstream }) {
  const checks = entries.filter((entry) => entry.check?.kind === "ancestor").map((entry) => runCheck({ git, entry, tag: upstream }));
  const dropRows = checks.filter((check) => check.result === "drop").map((check) => check.row);
  return { checks, dropRows };
}

// The ledger row a stack commit belongs to, or null.
export function rowOf(entries, subject) {
  return entries.find((entry) => entry.subjects.includes(subject))?.row ?? null;
}

// Replays the whole list. A conflict does not stop the run: the broken
// patch's commits come out and the replay starts again, so one run names
// every patch that no longer applies. Returns { ok, sha } when nothing
// conflicted, else { ok: false, conflicts: [...] }.
export function replayEach({ git, oldBase, onto, list, entries, ledger }) {
  const conflicts = [];
  let remaining = list;
  for (;;) {
    const result = replay({ git, onto, list: remaining, ledger });
    if (result.ok) return conflicts.length ? { ok: false, conflicts } : { ok: true, sha: result.sha };
    const { conflict } = result;
    const broken = remaining[conflict.index];
    const subject = broken.fixupOf ?? broken.subject;
    const row = rowOf(entries, subject);
    // Without the patches already taken out, this one may not apply even on
    // the old base: then it depends on them, and upstream is not to blame.
    const appliesOnOldBase = replay({ git, onto: oldBase, list: remaining.slice(0, conflict.index + 1), probe: true }).ok;
    const culprit = appliesOnOldBase ? findBreakingUpstream({ git, oldBase, tag: onto, list: remaining, index: conflict.index }) : null;
    const dependsOn = appliesOnOldBase ? [] : [...new Set(conflicts.map((c) => c.row ?? c.subject))];
    conflicts.push({ row, ...conflict, culprit, dependsOn });
    const out = new Set(row === null ? [subject] : entries.find((entry) => entry.row === row).subjects);
    remaining = remaining.filter((commit) => !out.has(commit.fixupOf ?? commit.subject));
  }
}

// One warning per broken patch, from the conflicts and from the gate's
// culprits. A gate regression names the upstream range since the last good
// main build, because the gate bisects patches, not upstream commits.
export function mainWarnings({ conflicts = [], gateReport = null, entries, upstreamRange }) {
  const warnings = conflicts.map(({ row, sha, subject, files, culprit, dependsOn = [] }) => ({
    row,
    cause: dependsOn.length ? "depends-on-broken-patch" : "conflict",
    dependsOn,
    commit: sha,
    subject,
    files,
    upstreamCommit: culprit ? { sha: culprit.sha, subject: culprit.subject } : null,
    upstreamRange: null,
  }));
  for (const culprit of gateReport?.culprits ?? []) {
    warnings.push({
      row: rowOf(entries, culprit.subject),
      cause: "gate",
      commit: culprit.sha,
      subject: culprit.subject,
      regressions: culprit.introduced,
      upstreamCommit: null,
      upstreamRange,
    });
  }
  return warnings;
}

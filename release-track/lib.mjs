// The release track: moves rob/patches onto a new upstream stable tag.
// See README.md, "Release track". cli.mjs wires these steps into the workflow.

import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdtempSync, readFileSync, realpathSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { LEDGER, LEDGER_DIR, isLedger } from "../patch-gate/ledger.mjs";

export const STABLE_TAG = /^v(\d+)\.(\d+)\.(\d+)$/;
// Upstream's SDK public input pins: git blob hashes that PINS_SCRIPT writes.
// The replay regenerates them, so a patch never has to carry a hand merge.
export const PINS = "tests/runner-e2e/source-sdk-public-inputs.json";
export const PINS_SCRIPT = "tests/runner-e2e/source-sdk-public-inputs.mjs";
// The side of a conflict the replay keeps in a file it writes itself, or null
// for a file it does not write.
const generatedSide = (file) => (isLedger(file) ? "--theirs" : file === PINS ? "--ours" : null);

export function makeGit(cwd) {
  const raw = (...args) => execFileSync("git", args, { cwd, encoding: "utf8", maxBuffer: 256 * 1024 * 1024, stdio: ["ignore", "pipe", "pipe"] });
  const git = (...args) => raw(...args).trim();
  // Output as git wrote it, for file contents where a trailing newline counts.
  git.raw = raw;
  // Runs git and returns { ok, out } without throwing.
  git.try = (...args) => {
    const result = spawnSync("git", args, { cwd, encoding: "utf8", maxBuffer: 256 * 1024 * 1024 });
    return { ok: result.status === 0, out: `${result.stdout ?? ""}${result.stderr ?? ""}`.trim() };
  };
  git.cwd = cwd;
  return git;
}

const lines = (text) => text.split("\n").filter(Boolean);
const versionOf = (tag) => STABLE_TAG.exec(tag)?.slice(1).map(Number);

export function compareTags(a, b) {
  const [x, y] = [versionOf(a), versionOf(b)];
  for (let i = 0; i < 3; i += 1) if (x[i] !== y[i]) return x[i] - y[i];
  return 0;
}

// Newest stable vX.Y.Z tag. Canaries, betas and package tags never match.
export function newestStableTag(tags) {
  return tags.filter((tag) => STABLE_TAG.test(tag)).sort(compareTags).at(-1) ?? null;
}

// v<version>-rob.<n>, with n one above the highest tag already cut for that version.
export function nextRobTag(tags, upstreamTag) {
  const prefix = `${upstreamTag}-rob.`;
  const used = tags.filter((tag) => tag.startsWith(prefix)).map((tag) => Number(tag.slice(prefix.length))).filter(Number.isInteger);
  return `${prefix}${used.length ? Math.max(...used) + 1 : 1}`;
}

// ---- Ledger: one file per patch in fork-patches/ ----

const BLOCK = /^```release-track\n([\s\S]*?)\n```$/gm;
const KINDS = new Set(["ancestor", "test", "manual"]);

export const ledgerFile = (row) => `${LEDGER_DIR}/${row}.md`;

// One patch's entry, from the ```release-track block in its file. `row` is the
// file's name without .md, and names the patch in the reports.
export function parseEntry(row, markdown) {
  const where = ledgerFile(row);
  const blocks = [...markdown.matchAll(BLOCK)];
  if (blocks.length !== 1) throw new Error(`${where}: needs one \`\`\`release-track block, has ${blocks.length}`);
  let parsed;
  try {
    parsed = JSON.parse(blocks[0][1]);
  } catch (error) {
    throw new Error(`${where}: the release-track block is not JSON: ${error.message}`);
  }
  const { subjects, check } = parsed;
  if (!Array.isArray(subjects) || subjects.length === 0) throw new Error(`${where}: subjects must list its commits`);
  if (!KINDS.has(check?.kind)) throw new Error(`${where}: check.kind must be one of ${[...KINDS].join(", ")}`);
  if (check.kind === "ancestor" && !check.commit) throw new Error(`${where}: an ancestor check needs commit`);
  if (check.kind === "test" && !(Array.isArray(check.files) && check.files.length)) throw new Error(`${where}: a test check needs files`);
  return { row, subjects, check };
}

// Every patch's entry on `ref`, in file-name order (numbers by value).
export function readLedger({ git, ref }) {
  const files = lines(git("ls-tree", "--name-only", ref, `${LEDGER_DIR}/`)).filter((file) => file.endsWith(".md"));
  if (files.length === 0) throw new Error(`${ref} has no patch files in ${LEDGER_DIR}/`);
  return files
    .map((file) => parseEntry(path.basename(file, ".md"), git.raw("cat-file", "blob", `${ref}:${file}`)))
    .sort((a, b) => a.row.localeCompare(b.row, "en", { numeric: true }));
}

// ---- Removal checks ----

// Runs a row's check against the clean tag. `tree` is a worktree at the tag
// with dependencies installed; it is needed only for test checks.
export function runCheck({ git, entry, tag, stack, tree, runTests = runVitest }) {
  const { check } = entry;
  if (check.kind === "manual") return { row: entry.row, kind: "manual", result: "manual", note: check.note ?? "no automatic check; check by hand" };
  if (check.kind === "ancestor") {
    const contained = git.try("merge-base", "--is-ancestor", check.commit, tag).ok;
    return { row: entry.row, kind: "ancestor", result: contained ? "drop" : "keep", note: `${check.commit} ${contained ? "is" : "is not"} in ${tag}` };
  }
  if (!tree) return { row: entry.row, kind: "test", result: "error", note: "no tree to run the test in" };
  const treeGit = makeGit(tree);
  try {
    // Our test files go onto the clean tag; nothing else of the patch does.
    treeGit("checkout", stack, "--", ...check.files);
    const outcome = runTests({ tree, files: check.files, name: check.name });
    const passed = outcome.passed > 0 && outcome.failed === 0;
    return {
      row: entry.row,
      kind: "test",
      result: passed ? "drop" : "keep",
      note: `${outcome.passed} passed, ${outcome.failed} failed${outcome.error ? ` (${outcome.error})` : ""}`,
    };
  } catch (error) {
    return { row: entry.row, kind: "test", result: "error", note: String(error.message ?? error).slice(0, 500) };
  } finally {
    treeGit.try("reset", "-q", "--hard", "HEAD");
    treeGit.try("clean", "-fdq", "--", ...check.files);
  }
}

// Reads vitest's JSON report. A run where no test ran is not a pass.
export function readVitestReport(json) {
  const report = JSON.parse(json);
  return { passed: report.numPassedTests ?? 0, failed: (report.numFailedTests ?? 0) + (report.numFailedTestSuites ?? 0) };
}

export function runVitest({ tree, files, name }) {
  const dir = mkdtempSync(path.join(tmpdir(), "release-track-"));
  const out = path.join(dir, "report.json");
  try {
    const args = ["exec", "vitest", "run", ...files, ...(name ? ["-t", name] : []), "--reporter=json", "--outputFile", out];
    const result = spawnSync("pnpm", args, { cwd: tree, encoding: "utf8", timeout: 20 * 60 * 1000, maxBuffer: 256 * 1024 * 1024 });
    try {
      return readVitestReport(readFileSync(out, "utf8"));
    } catch {
      return { passed: 0, failed: 0, error: `vitest exited ${result.status} without a report` };
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

// ---- Replay: the rebase ----

const FIXUP = /^(?:fixup|squash|amend)! (.*)$/;

// The commits to replay, in order: every non-merge commit between the old
// base and the stack (merges flatten into one line), with fixup! commits moved
// right after their target and the dropped rows' commits taken out.
// Commits that change only the ledger are left out; the replay ends with one
// commit that writes the ledger as it should be. `position` is a commit's place
// in the stack before the fixups move.
export function replayList({ git, oldBase, stack, dropSubjects = [] }) {
  // Walk the first-parent line, as the gate does; a merge contributes the
  // commits it brought in, oldest first.
  const commits = [];
  for (const step of lines(git("rev-list", "--first-parent", "--reverse", `${oldBase}..${stack}`))) {
    const parents = git("log", "-1", "--format=%P", step).split(" ");
    const shas = parents.length > 1 ? lines(git("rev-list", "--reverse", "--topo-order", "--no-merges", `${parents[0]}..${step}`)) : [step];
    for (const sha of shas) commits.push({ sha, subject: git("log", "-1", "--format=%s", sha), position: commits.length });
  }
  const dropped = new Set(dropSubjects);
  const docsOnly = (sha) => {
    const files = lines(git("diff-tree", "--no-commit-id", "--name-only", "-r", sha));
    return files.length > 0 && files.every(isLedger);
  };
  const ordered = [];
  for (const commit of commits) {
    const target = FIXUP.exec(commit.subject)?.[1];
    if (dropped.has(commit.subject) || (target && dropped.has(target))) continue;
    if (docsOnly(commit.sha)) continue;
    if (target) {
      const at = ordered.findLastIndex((c) => c.subject === target || c.fixupOf === target);
      if (at >= 0) {
        ordered.splice(at + 1, 0, { ...commit, fixupOf: target });
        continue;
      }
    }
    ordered.push(commit);
  }
  return ordered;
}

function withWorktree(git, ref, fn) {
  // The pins script refuses a root that is not its own real path.
  const dir = realpathSync(mkdtempSync(path.join(tmpdir(), "release-track-wt-")));
  git("worktree", "add", "-q", "--detach", dir, ref);
  try {
    return fn(makeGit(dir));
  } finally {
    git.try("worktree", "remove", "--force", dir);
    rmSync(dir, { recursive: true, force: true });
  }
}

const conflicted = (wt) => lines(wt("diff", "--name-only", "--diff-filter=U"));

// After a failed cherry-pick: when every conflicted file is one the replay
// writes itself, takes the generatedSide of each and returns []. Otherwise
// returns the conflicted files. Throws git's error when no file is in conflict:
// then git itself failed, and the patch is not to blame.
function resolveGenerated(wt, picked, commit) {
  const files = conflicted(wt);
  if (files.length === 0) throw new Error(`git cherry-pick of ${commit.sha.slice(0, 10)} (${commit.subject}) failed without a conflict:\n${picked.out}`);
  if (files.some((file) => !generatedSide(file))) return files;
  for (const file of files) {
    // The side it keeps may have deleted the file.
    if (wt.try("checkout", generatedSide(file), "--", file).ok) wt("add", "--", file);
    else wt("rm", "-qf", "--", file);
  }
  return [];
}

// One commit with a patch and the fixups that follow it in `list` folded in,
// on the patch's own parent, so it picks as the patch will look after the
// rebase. A fixup that moves the patch off lines upstream changed then clears
// the conflict. A conflict only in files the replay writes itself resolves as
// in replay(). Returns null when the fixups do not apply on the patch alone.
function foldFixups(git, commit, fixups) {
  return withWorktree(git, commit.sha, (fold) => {
    for (const fixup of fixups) {
      const picked = fold.try("cherry-pick", "--no-commit", "--allow-empty", fixup.sha);
      if (!picked.ok && resolveGenerated(fold, picked, fixup).length) return null;
      fold.try("cherry-pick", "--quit");
    }
    const tree = fold("write-tree");
    return git("commit-tree", tree, "-p", `${commit.sha}^`, "-m", `folded ${commit.subject}`);
  });
}

// Cherry-picks `list` onto `onto` in a scratch worktree. A conflict only in
// files the replay writes itself resolves: the ledger takes the picked side
// (the ledger commit at the end rewrites it), and the SDK pins take the side
// already replayed (the pins commit at the end regenerates them).
// A patch and the fixups right after it pick as one folded commit.
// A probe (`probe: true`) only asks whether the list applies, so it skips the
// pins commit: the pins never decide that, and upstream's pins script refuses
// to run on an upstream commit whose pnpm-lock.yaml is not reviewed.
// `ledger` is { ref, drop }: the ledger as it is on `ref`, without the files of
// the rows in `drop`.
// Returns { ok, sha } or { ok: false, conflict: { index, sha, subject, files } };
// `index` is the patch's last fixup, so a slice up to it keeps the fixups.
export function replay({ git, onto, list, ledger, probe = false }) {
  const ledgerSha = ledger && git("rev-parse", `${ledger.ref}^{commit}`);
  return withWorktree(git, onto, (wt) => {
    const committed = new Set();
    for (let index = 0; index < list.length; index += 1) {
      const commit = list[index];
      let fixups = [];
      while (!commit.fixupOf && list[index + 1 + fixups.length]?.fixupOf === commit.subject) fixups.push(list[index + 1 + fixups.length]);
      const folded = fixups.length ? foldFixups(git, commit, fixups) : null;
      if (!folded) fixups = [];
      const picked = wt.try("cherry-pick", "--no-commit", "--allow-empty", folded ?? commit.sha);
      const files = picked.ok ? [] : resolveGenerated(wt, picked, commit);
      if (files.length) {
        wt.try("cherry-pick", "--abort");
        wt.try("reset", "-q", "--hard");
        return { ok: false, conflict: { index: index + fixups.length, sha: commit.sha, subject: commit.subject, files } };
      }
      index += fixups.length;
      if (wt.try("diff", "--cached", "--quiet").ok) {
        // Upstream already has this change.
        wt.try("cherry-pick", "--quit");
        continue;
      }
      // A fixup folds into its target, unless upstream already had the target.
      if (commit.fixupOf && committed.has(commit.fixupOf)) wt("commit", "-q", "--amend", "--no-edit");
      else wt("commit", "-q", "-C", commit.sha);
      committed.add(commit.fixupOf ?? commit.subject);
      wt.try("cherry-pick", "--quit");
    }
    if (!probe) refreshPins(wt, onto);
    if (ledger) {
      wt("rm", "-rq", "--ignore-unmatch", "--", LEDGER, LEDGER_DIR);
      wt("checkout", ledgerSha, "--", LEDGER, LEDGER_DIR);
      for (const row of ledger.drop ?? []) wt("rm", "-qf", "--", ledgerFile(row));
      if (!wt.try("diff", "--cached", "--quiet").ok) wt("commit", "-q", "-m", `docs(patches): ledger for ${onto}\n\nWritten by the release track.`);
    }
    return { ok: true, sha: wt("rev-parse", "HEAD") };
  });
}

// Rewrites the SDK pins for the replayed tree, as upstream's DEVELOPING.md
// says to after a change to packages/shared or the plugin SDK, and commits
// them when they changed. A tree without the pins script has nothing to do.
function refreshPins(wt, onto) {
  if (!existsSync(path.join(wt.cwd, PINS_SCRIPT))) return;
  execFileSync("node", [PINS_SCRIPT, wt("rev-parse", "HEAD"), "--write"], { cwd: wt.cwd, stdio: ["ignore", "pipe", "pipe"] });
  if (wt.try("diff", "--quiet", "--", PINS).ok) return;
  wt("add", "--", PINS);
  wt("commit", "-q", "-m", `test(runner-e2e): SDK public input pins for ${onto}\n\nWritten by the release track.`);
}

// The files that differ between two commits, without those the replay writes
// itself.
export function changedFiles({ git, from, to }) {
  return lines(git("diff", "--name-only", "--no-renames", from, to)).filter((file) => !generatedSide(file));
}

// The fixups that can cause a conflict replay() found: those that touch a file
// in conflict and were folded into the commit in conflict, or moved ahead of it
// from a later place in the stack. A moved fixup can break a patch that it does
// not belong to, and replay() then names only that patch.
export function fixupsBehind({ git, list, conflict }) {
  const at = list.findIndex((commit) => commit.sha === conflict.sha);
  return list.slice(0, conflict.index + 1).filter((commit, index) => {
    if (!commit.fixupOf || (index < at && commit.position < list[at].position)) return false;
    return lines(git("diff-tree", "--no-commit-id", "--name-only", "-r", commit.sha)).some((file) => conflict.files.includes(file));
  });
}

// Finds the first upstream commit (first-parent, between the old base and
// the tag) onto which the stack up to and including `list[index]` no longer
// applies. The old base is known good and the tag known bad, as in
// `git bisect --first-parent`. Returns null when the tag is the old base: then
// no upstream commit is to blame.
export function findBreakingUpstream({ git, oldBase, tag, list, index }) {
  const upstream = lines(git("rev-list", "--first-parent", "--reverse", `${oldBase}..${tag}`));
  if (upstream.length === 0) return null;
  const prefix = list.slice(0, index + 1);
  let good = -1;
  let bad = upstream.length - 1;
  let probes = 0;
  while (bad - good > 1) {
    const mid = Math.floor((good + bad) / 2);
    probes += 1;
    if (replay({ git, onto: upstream[mid], list: prefix, probe: true }).ok) good = mid;
    else bad = mid;
  }
  const sha = upstream[bad];
  return { sha, subject: git("log", "-1", "--format=%s", sha), range: upstream.length, probes };
}

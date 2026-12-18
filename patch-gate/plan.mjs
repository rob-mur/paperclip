#!/usr/bin/env node
// Plans a gate run from the stack checked out in the current directory.
//
//   node plan.mjs plan --stack <ref> [--name <branch>] [--base <tag-or-sha>]
//                      [--upstream-port --upstream <upstream master ref>] --out <plan.json>
//     Finds the base and the patch commits, and writes plan.json. With no
//     --base, the base is the newest stable tag in the stack's history, or for
//     an upstream port the stack's merge-base with upstream master.
//     Writes base_sha, cache_key, node_version and trees to $GITHUB_OUTPUT.
//     node_version is the exact Node running this script; every lane uses it.
//   node plan.mjs matrix --plan <plan.json> --base-cached <true|false>
//     Writes the first-pass job matrix to $GITHUB_OUTPUT: every lane on base
//     (unless cached) and on the whole stack. Prefix trees run later, only for
//     lanes that regress on the whole stack (see compare.mjs --bisect).

import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { appendFileSync, readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { parseArgs } from "node:util";
import { parseChangedLines } from "./parse.mjs";

const here = path.dirname(fileURLToPath(import.meta.url));
// The files that decide what a lane result contains. They key the base cache.
const RESULT_INPUTS = ["lanes.mjs", "run-lane.mjs", "parse.mjs"];
const DOCS_ONLY = new Set(["PATCHES.md"]);
const STABLE_TAG = /^v\d+\.\d+\.\d+$/;

const git = (...args) => execFileSync("git", args, { encoding: "utf8", maxBuffer: 256 * 1024 * 1024 }).trim();
const lines = (text) => text.split("\n").filter(Boolean);

function output(name, value) {
  const text = typeof value === "string" ? value : JSON.stringify(value);
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `${name}=${text}\n`);
  console.log(`${name}=${text}`);
}

export function findBase(stack) {
  // The newest stable release tag in the stack's history. `git describe` would
  // pick a canary or beta tag, which the stack is not based on.
  const tags = lines(git("tag", "--merged", stack, "--sort=-v:refname", "--list", "v*")).filter((tag) => STABLE_TAG.test(tag));
  if (tags.length === 0) throw new Error(`no stable vX.Y.Z tag in the history of ${stack}`);
  return tags[0];
}

// An upstream port sits on upstream master, thousands of commits past the
// newest stable tag. Planning from that tag diffs every one of those commits
// and runs out of memory after minutes (MAC-1224), so a port is based on its
// merge-base with master instead.
export function findPortBase(stack, upstream) {
  const fail = (why) =>
    new Error(`an upstream port with no --base needs upstream master to find its base: ${why}. Pass --base <master sha>.`);
  if (!upstream) throw fail("no --upstream given");
  let upstreamSha;
  try {
    upstreamSha = git("rev-parse", "--verify", "--quiet", `${upstream}^{commit}`);
  } catch {
    throw fail(`${upstream} is not a commit here`);
  }
  return git("merge-base", stack, upstreamSha);
}

function plan({ stack, name = stack, base, upstreamPort = false, upstream, out }) {
  const stackSha = git("rev-parse", `${stack}^{commit}`);
  const baseRef = base || (upstreamPort ? findPortBase(stackSha, upstream) : findBase(stackSha));
  const baseSha = git("rev-parse", `${baseRef}^{commit}`);
  git("merge-base", "--is-ancestor", baseSha, stackSha);

  const commits = lines(git("rev-list", "--first-parent", "--reverse", `${baseSha}..${stackSha}`)).map((sha) => ({
    sha,
    subject: git("log", "-1", "--format=%s", sha),
    files: lines(git("diff-tree", "--no-commit-id", "--name-only", "-r", "--root", sha)),
  }));
  if (commits.length === 0) throw new Error(`${stack} has no commits on top of ${baseRef}`);

  const trees = [
    { id: "base", kind: "base", sha: baseSha, label: `base ${baseRef}`, commits: [], changedFiles: [], patchFiles: [], patchMovedFiles: [], changedLines: {} },
  ];
  let folded = [];
  for (const commit of commits) {
    const docsOnly = commit.files.length > 0 && commit.files.every((file) => DOCS_ONLY.has(file));
    folded.push({ sha: commit.sha, subject: commit.subject, docsOnly });
    if (docsOnly) continue;
    const index = trees.length;
    trees.push({
      id: `p${index}`,
      kind: "prefix",
      patchIndex: index,
      sha: commit.sha,
      subject: commit.subject,
      label: `base + patches 1..${index}`,
      commits: folded,
      changedFiles: lines(git("diff", "--name-only", baseSha, commit.sha)),
      // The files this patch changes, against the tree before it.
      patchFiles: lines(git("diff", "--name-only", trees.at(-1).sha, commit.sha)),
      // The files it adds, removes or renames: these can move tests between shards.
      patchMovedFiles: lines(git("diff", "--name-only", "--diff-filter=ADRC", trees.at(-1).sha, commit.sha)),
      changedLines: parseChangedLines(git("diff", "-U0", "--no-color", "--no-ext-diff", baseSha, commit.sha)),
    });
    folded = [];
  }
  if (trees.length === 1) throw new Error(`${stack} has only docs commits on top of ${baseRef}`);
  const last = trees.at(-1);
  last.whole = true;
  last.label = `base + whole stack (${last.patchIndex} patches)`;
  // Docs-only commits after the last patch do not change what runs.
  const trailing = folded;

  const resultHash = createHash("sha256");
  for (const file of RESULT_INPUTS) resultHash.update(readFileSync(path.join(here, file)));
  // Every lane of a run uses the exact Node that ran the plan, and base
  // results are only reused under that same Node: a newer Node 24 on a new
  // runner image can fail a test that the older one passes (MAC-1544).
  const nodeVersion = process.versions.node;
  const cacheKey = `patch-gate-base-v2-${baseSha}-node${nodeVersion}-${resultHash.digest("hex").slice(0, 16)}`;

  const result = {
    schema: "patch-gate.plan@1",
    stack: name,
    stackSha,
    baseRef,
    baseSha,
    nodeVersion,
    cacheKey,
    trailingDocsCommits: trailing,
    trees,
  };
  writeFileSync(out, `${JSON.stringify(result, null, 2)}\n`);
  output("base_sha", baseSha);
  output("base_ref", baseRef);
  output("cache_key", cacheKey);
  output("node_version", nodeVersion);
  console.log(`patch-gate: ${name} = ${baseRef} + ${trees.length - 1} patches (${commits.length} commits)`);
  for (const tree of trees) console.log(`  ${tree.id}  ${tree.sha.slice(0, 9)}  ${tree.subject ?? tree.label}`);
}

async function matrix({ planFile, baseCached }) {
  const { LANES } = await import("./lanes.mjs");
  const planned = JSON.parse(readFileSync(planFile, "utf8"));
  const include = [];
  for (const tree of planned.trees) {
    if (tree.kind === "base" && baseCached) continue;
    if (tree.kind === "prefix" && !tree.whole) continue;
    for (const lane of LANES) {
      include.push({
        tree: tree.id,
        sha: tree.sha,
        lane: lane.id,
        history: lane.fullHistory ? 0 : 1,
        rust: Boolean(lane.rust),
        name: `lane-${tree.id}-${lane.id}`,
      });
    }
  }
  output("matrix", { include });
  console.log(`patch-gate: ${include.length} lane jobs${baseCached ? " (base results cached)" : ""}`);
}

const [command, ...rest] = process.argv.slice(2);
const { values } = parseArgs({
  args: rest,
  options: {
    stack: { type: "string" },
    name: { type: "string" },
    base: { type: "string" },
    "upstream-port": { type: "boolean" },
    upstream: { type: "string" },
    out: { type: "string" },
    plan: { type: "string" },
    "base-cached": { type: "string" },
  },
});
if (command === "plan") {
  if (!values.stack || !values.out) throw new Error("plan needs --stack and --out");
  plan({
    stack: values.stack,
    name: values.name || values.stack,
    base: values.base || undefined,
    upstreamPort: values["upstream-port"] ?? false,
    upstream: values.upstream || undefined,
    out: values.out,
  });
} else if (command === "matrix") {
  if (!values.plan) throw new Error("matrix needs --plan");
  await matrix({ planFile: values.plan, baseCached: values["base-cached"] === "true" });
} else {
  throw new Error("usage: plan.mjs plan|matrix ...");
}

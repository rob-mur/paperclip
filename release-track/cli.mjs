#!/usr/bin/env node
// The release track's steps, run from a checkout of the stack.
//
//   node cli.mjs detect --stack <ref> [--tag <tag>] [--always true]
//     Writes proceed, tag, old_base and stack_sha to $GITHUB_OUTPUT. proceed
//     is false when the stack already sits on the newest upstream stable tag,
//     no tag was asked for and --always is not true. Needs the upstream tags fetched (see the
//     workflow).
//   node cli.mjs prepare --stack <ref> [--name <branch>] --tag <tag> --old-base <tag> [--tree <dir>] --out prepare.json
//     Runs each row's removal check, then replays the stack onto the tag
//     without the rows that can go. On a conflict it names the patch and the
//     upstream commit that broke it. Writes rebase_ok and candidate_sha.
//   node cli.mjs check --stack <ref>
//     Replays the stack onto the stable tag it already sits on. Exits 1 on a
//     conflict, and names the commit, the files and the fixups behind it. Also
//     exits 1 when the result differs from the stack, and names the files. The
//     PR check on rob/patches runs it on the merged result.
//   node cli.mjs next-tag --tag <upstream tag>
//     Writes tag=v<version>-rob.<n>, one above the tags already in the repo.
//   node cli.mjs report --prepare prepare.json [--gate <result>] [--gate-report <file>]
//                       [--shipped <tag>] [--would-ship <tag>] --out release-track-report.json
//     Writes the report and the job summary. Exits 1 when the run did not ship
//     (or, in a dry run, would not have shipped).

import { appendFileSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { parseArgs } from "node:util";
import {
  STABLE_TAG,
  changedFiles,
  compareTags,
  findBreakingUpstream,
  fixupsBehind,
  makeGit,
  newestStableTag,
  nextRobTag,
  readLedger,
  replay,
  replayList,
  runCheck,
} from "./lib.mjs";

const [command, ...rest] = process.argv.slice(2);
const { values } = parseArgs({
  args: rest,
  options: {
    stack: { type: "string" },
    name: { type: "string" },
    tag: { type: "string", default: "" },
    always: { type: "string", default: "false" },
    "old-base": { type: "string" },
    tree: { type: "string" },
    out: { type: "string" },
    prepare: { type: "string" },
    gate: { type: "string", default: "" },
    "gate-report": { type: "string" },
    shipped: { type: "string", default: "" },
    "would-ship": { type: "string", default: "" },
  },
});
const git = makeGit(process.cwd());

function output(name, value) {
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `${name}=${value}\n`);
  console.log(`${name}=${value}`);
}
const summary = (text) => {
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${text}\n`);
  console.log(text);
};

// The stable tag the stack sits on.
function baseOf(stack) {
  const base = newestStableTag(git("tag", "--merged", stack, "--list", "v*").split("\n"));
  if (!base) throw new Error(`no stable tag in the history of ${stack}`);
  return base;
}

function conflictLines({ conflict, fixups }) {
  const name = ({ sha, subject }) => `\`${subject}\` (\`${sha.slice(0, 10)}\`)`;
  const out = [`**Conflict** in ${name(conflict)}, files: ${conflict.files.map((file) => `\`${file}\``).join(", ")}.`];
  const others = fixups.filter((fixup) => fixup.sha !== conflict.sha);
  if (others.length) out.push("", "Fixups that touch these files and fold in at or before this commit:", "", ...others.map((fixup) => `- ${name(fixup)}`));
  return out;
}

function check() {
  const { stack } = values;
  const base = baseOf(stack);
  const list = replayList({ git, oldBase: base, stack });
  // A probe: whether the stack applies does not depend on the SDK pins.
  const result = replay({ git, onto: base, list, probe: true });
  if (result.ok) {
    const lost = changedFiles({ git, from: stack, to: result.sha });
    if (lost.length === 0) {
      summary(`The stack replays onto its own base \`${base}\`: ${list.length} commits, no conflict, same files.`);
      return;
    }
    summary([
      `## The stack changes when it replays onto its own base \`${base}\``,
      "",
      "No commit conflicts, but these files differ from the stack after the replay:",
      "",
      ...lost.map((file) => `- \`${file}\``),
      "",
      "The release track moves each `fixup!` commit next to its patch. A fixup of an earlier patch that removes a line a later patch adds then has no effect, because the later patch adds the line again. Make it a fixup of the patch that adds the line.",
    ].join("\n"));
    process.exitCode = 1;
    return;
  }
  const { conflict } = result;
  summary([
    `## The stack does not replay onto its own base \`${base}\``,
    "",
    ...conflictLines({ conflict, fixups: fixupsBehind({ git, list, conflict }) }),
    "",
    "The release track moves each `fixup!` commit next to its patch, so a fixup of an earlier patch must not edit lines that a later patch adds, or lines next to them. Split it into one `fixup!` commit for each patch whose lines it edits. For lines next to a later patch's lines, make it a fixup of that later patch.",
  ].join("\n"));
  process.exitCode = 1;
}

function detect() {
  const stackSha = git("rev-parse", `${values.stack}^{commit}`);
  const oldBase = baseOf(stackSha);
  const newest = newestStableTag(git("tag", "--list", "v*").split("\n").filter(Boolean));
  const tag = values.tag || newest;
  if (!STABLE_TAG.test(tag)) throw new Error(`${tag} is not a stable vX.Y.Z tag`);
  if (compareTags(tag, oldBase) < 0) throw new Error(`${tag} is older than the stack's base ${oldBase}`);
  const proceed = Boolean(values.tag) || values.always === "true" || compareTags(tag, oldBase) > 0;
  output("proceed", proceed);
  output("tag", tag);
  output("old_base", oldBase);
  output("stack_sha", stackSha);
  if (!proceed) summary(`No new upstream stable tag: \`${values.stack}\` is already on \`${oldBase}\`, the newest. Nothing to do.`);
}

function prepare() {
  const { stack, tag, tree } = values;
  const oldBase = values["old-base"];
  const entries = readLedger({ git, ref: stack });
  const checks = entries.map((entry) => runCheck({ git, entry, tag, stack, tree }));
  const dropRows = checks.filter((check) => check.result === "drop").map((check) => check.row);
  const dropSubjects = entries.filter((entry) => dropRows.includes(entry.row)).flatMap((entry) => entry.subjects);
  const list = replayList({ git, oldBase, stack, dropSubjects });

  // Each subject named in the ledger should be in the stack; a missing one
  // means the ledger and the commits have drifted apart.
  const subjects = new Set(list.map((commit) => commit.subject));
  const unmatched = entries
    .filter((entry) => !dropRows.includes(entry.row))
    .flatMap((entry) => entry.subjects.filter((subject) => !subjects.has(subject)).map((subject) => ({ row: entry.row, subject })));

  const result = replay({ git, onto: tag, list, ledger: { ref: stack, drop: dropRows } });
  let failure = null;
  if (!result.ok) {
    const { conflict } = result;
    failure = { conflict, fixups: fixupsBehind({ git, list, conflict }), culprit: findBreakingUpstream({ git, oldBase, tag, list, index: conflict.index }) };
  }

  const prepared = {
    schema: "release-track.prepare@1",
    stack: values.name || stack,
    stackSha: git("rev-parse", `${stack}^{commit}`),
    oldBase,
    tag,
    checks,
    dropRows,
    unmatched,
    commits: list.map(({ sha, subject, fixupOf }) => ({ sha, subject, fixupOf: fixupOf ?? null })),
    rebase: result.ok ? { ok: true, sha: result.sha } : { ok: false, ...failure },
  };
  writeFileSync(values.out, `${JSON.stringify(prepared, null, 2)}\n`);
  output("rebase_ok", result.ok);
  output("candidate_sha", result.ok ? result.sha : "");
}

function report() {
  const prepared = JSON.parse(readFileSync(values.prepare, "utf8"));
  const gateReport = values["gate-report"] && existsSync(values["gate-report"]) ? JSON.parse(readFileSync(values["gate-report"], "utf8")) : null;
  const { rebase } = prepared;
  const gate = rebase.ok ? values.gate || "not run" : "skipped: the rebase failed";
  const dryRun = Boolean(values["would-ship"]);
  const shipped = values.shipped || null;
  const outcome = shipped ? "shipped" : dryRun && rebase.ok && gate === "success" ? "dry run: would ship" : "not shipped";
  const final = { schema: "release-track.report@1", outcome, shipped, wouldShip: values["would-ship"] || null, gate, gateVerdict: gateReport?.verdict ?? null, ...prepared };
  writeFileSync(values.out, `${JSON.stringify(final, null, 2)}\n`);

  const out = [];
  out.push(`## Release track: \`${prepared.stack}\` onto \`${prepared.tag}\``, "");
  out.push(`**Result: ${outcome}.**${shipped ? ` Tag \`${shipped}\`.` : ""}${dryRun ? ` Would tag \`${values["would-ship"]}\` and move \`${prepared.stack}\` to \`${rebase.sha ?? "-"}\`.` : ""}`, "");
  out.push(`From \`${prepared.oldBase}\` (stack at \`${prepared.stackSha.slice(0, 10)}\`) to \`${prepared.tag}\`.`, "");
  out.push("### Removal checks", "", "| Row | Check | Result | Note |", "|---|---|---|---|");
  for (const check of prepared.checks) out.push(`| ${check.row} | ${check.kind} | ${check.result} | ${String(check.note).replaceAll("|", "\\|").replaceAll("\n", " ")} |`);
  out.push("", prepared.dropRows.length ? `Dropped rows: ${prepared.dropRows.join(", ")}.` : "No row can be dropped.", "");
  if (prepared.unmatched.length) {
    out.push("**Ledger subjects not found in the stack** (fix the patch file):", "");
    for (const { row, subject } of prepared.unmatched) out.push(`- row ${row}: ${subject}`);
    out.push("");
  }
  out.push("### Rebase", "");
  if (rebase.ok) {
    out.push(`Clean. ${prepared.commits.length} commits replayed (merges flattened, \`fixup!\` commits folded in), candidate \`${rebase.sha.slice(0, 10)}\`.`);
  } else {
    const { culprit } = rebase;
    out.push(...conflictLines(rebase));
    if (culprit) out.push("", `Upstream commit that broke it: \`${culprit.sha.slice(0, 10)}\` ${culprit.subject} (bisected ${culprit.range} first-parent commits in ${culprit.probes} steps).`);
    else out.push("", `No upstream commit is to blame: the stack already sits on \`${prepared.tag}\`.`);
    out.push("", `\`${prepared.stack}\` stays on the last good build.`);
  }
  out.push("", "### Gate", "", `Result: ${gate}${gateReport ? `, verdict \`${gateReport.verdict}\`` : ""}. The gate's own summary and its \`patch-gate-report\` artifact name the patch on a regression.`);
  summary(out.join("\n"));
  if (outcome === "not shipped") process.exitCode = 1;
}

function nextTag() {
  output("tag", nextRobTag(git("tag", "--list").split("\n"), values.tag));
}

const commands = { detect, prepare, check, "next-tag": nextTag, report };
if (!commands[command]) throw new Error(`usage: cli.mjs detect|prepare|check|next-tag|report ...`);
commands[command]();

#!/usr/bin/env node
// The main track's steps, run from a checkout of the stack.
//
//   node main-cli.mjs detect --stack <ref> --upstream <ref> [--always true]
//     Writes proceed, upstream_sha, old_base, stack_sha, version and
//     last_good to $GITHUB_OUTPUT. proceed is false when the newest main tag
//     was built from this same upstream commit and stack, unless --always.
//   node main-cli.mjs prepare --stack <sha> [--name <branch>] --upstream <sha> --old-base <tag> --out prepare.json
//     Replays the stack onto the upstream commit. Each patch that conflicts
//     comes out and the replay goes on, so the result names all of them, each
//     with the upstream commit that broke it. Writes rebase_ok and candidate_sha.
//   node main-cli.mjs next-tag --version <vX.Y.Z> --upstream <sha>
//     Writes tag=<version>-main.<short sha>-rob.<n>.
//   node main-cli.mjs tag-message --tag <tag> --upstream <sha> --stack <sha> --run-url <url>
//     Prints the tag's annotation, which the next detect reads.
//   node main-cli.mjs report --prepare prepare.json [--gate <result>] [--gate-report <file>]
//                            [--published <tag>] [--would-publish <tag>] --last-good <sha> --out main-track-report.json
//     Writes the report, with one warning per broken patch, and the job
//     summary. Exits 1 when nothing was published (or, in a dry run, would be).

import { appendFileSync, existsSync, readFileSync, writeFileSync } from "node:fs";
import { parseArgs } from "node:util";
import { LEDGER, dropFromLedger, makeGit, newestStableTag, parseLedger, replayList } from "./lib.mjs";
import { mainChecks, mainTagMessage, mainVersion, mainWarnings, nextMainTag, readMainTagMessage, replayEach } from "./main.mjs";

const [command, ...rest] = process.argv.slice(2);
const { values } = parseArgs({
  args: rest,
  options: {
    stack: { type: "string" },
    name: { type: "string" },
    upstream: { type: "string" },
    always: { type: "string", default: "false" },
    "old-base": { type: "string" },
    version: { type: "string" },
    out: { type: "string" },
    prepare: { type: "string" },
    gate: { type: "string", default: "" },
    "gate-report": { type: "string" },
    published: { type: "string", default: "" },
    "would-publish": { type: "string", default: "" },
    "last-good": { type: "string", default: "" },
    tag: { type: "string" },
    "run-url": { type: "string", default: "" },
  },
});
const git = makeGit(process.cwd());
const lines = (text) => text.split("\n").filter(Boolean);

function output(name, value) {
  if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `${name}=${value}\n`);
  console.log(`${name}=${value}`);
}
const summary = (text) => {
  if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${text}\n`);
  console.log(text);
};

function detect() {
  const stackSha = git("rev-parse", `${values.stack}^{commit}`);
  const upstreamSha = git("rev-parse", `${values.upstream}^{commit}`);
  const oldBase = newestStableTag(lines(git("tag", "--merged", stackSha, "--list", "v*")));
  if (!oldBase) throw new Error(`no stable tag in the history of ${values.stack}`);
  if (!git.try("merge-base", "--is-ancestor", oldBase, upstreamSha).ok) throw new Error(`${oldBase} is not in the history of upstream ${upstreamSha}`);

  const last = lines(git("tag", "--list", "v*-main.*-rob.*", "--sort=-creatordate"))[0];
  const built = last ? readMainTagMessage(git("tag", "--list", "--format=%(contents)", last)) : { upstream: null, stack: null };
  const same = built.upstream === upstreamSha && built.stack === stackSha;
  const proceed = values.always === "true" || !same;

  output("proceed", proceed);
  output("upstream_sha", upstreamSha);
  output("old_base", oldBase);
  output("stack_sha", stackSha);
  output("version", mainVersion(lines(git("tag", "--merged", upstreamSha, "--list", "canary/v*"))));
  output("last_good", built.upstream ?? git("rev-parse", `${oldBase}^{commit}`));
  if (!proceed) summary(`Nothing new: \`${last}\` is already \`${values.stack}\` on upstream \`${upstreamSha.slice(0, 10)}\`.`);
}

function prepare() {
  const { stack, upstream } = values;
  const oldBase = values["old-base"];
  const ledgerText = git.raw("cat-file", "blob", `${stack}:${LEDGER}`);
  const entries = parseLedger(ledgerText);
  const { checks, dropRows } = mainChecks({ git, entries, upstream });
  const dropSubjects = entries.filter((entry) => dropRows.includes(entry.row)).flatMap((entry) => entry.subjects);
  const list = replayList({ git, oldBase, stack, dropSubjects });
  const subjects = new Set(list.map((commit) => commit.subject));
  const unmatched = entries
    .filter((entry) => !dropRows.includes(entry.row))
    .flatMap((entry) => entry.subjects.filter((subject) => !subjects.has(subject)).map((subject) => ({ row: entry.row, subject })));

  const result = replayEach({ git, oldBase, onto: upstream, list, entries, ledger: dropFromLedger(ledgerText, dropRows) });
  const prepared = {
    schema: "main-track.prepare@1",
    stack: values.name || stack,
    stackSha: git("rev-parse", `${stack}^{commit}`),
    oldBase,
    upstream: git("rev-parse", `${upstream}^{commit}`),
    entries: entries.map(({ row, subjects: rowSubjects }) => ({ row, subjects: rowSubjects })),
    checks,
    dropRows,
    unmatched,
    commits: list.map(({ sha, subject, fixupOf }) => ({ sha, subject, fixupOf: fixupOf ?? null })),
    rebase: result.ok ? { ok: true, sha: result.sha } : { ok: false, conflicts: result.conflicts },
  };
  writeFileSync(values.out, `${JSON.stringify(prepared, null, 2)}\n`);
  output("rebase_ok", result.ok);
  output("candidate_sha", result.ok ? result.sha : "");
}

function nextTag() {
  output("tag", nextMainTag(lines(git("tag", "--list")), values.version, values.upstream));
}

const short = (sha) => (sha ? sha.slice(0, 10) : "-");

function report() {
  const prepared = JSON.parse(readFileSync(values.prepare, "utf8"));
  const gateReport = values["gate-report"] && existsSync(values["gate-report"]) ? JSON.parse(readFileSync(values["gate-report"], "utf8")) : null;
  const { rebase } = prepared;
  const gate = rebase.ok ? values.gate || "not run" : "skipped: a patch conflicts";
  const published = values.published || null;
  const wouldPublish = values["would-publish"] || null;
  const upstreamRange = { from: values["last-good"] || null, to: prepared.upstream };
  const warnings = mainWarnings({ conflicts: rebase.conflicts ?? [], gateReport, entries: prepared.entries, upstreamRange });
  const outcome = published ? "published" : wouldPublish ? "dry run: would publish" : warnings.length ? "early warning" : "not published";
  const final = { schema: "main-track.report@1", outcome, published, wouldPublish, gate, gateVerdict: gateReport?.verdict ?? null, warnings, ...prepared };
  writeFileSync(values.out, `${JSON.stringify(final, null, 2)}\n`);

  const out = [];
  out.push(`## Main track: \`${prepared.stack}\` onto upstream \`${short(prepared.upstream)}\``, "");
  out.push(`**Result: ${outcome}.**${published ? ` Tag \`${published}\` on \`rob/patches-main\`.` : ""}${wouldPublish ? ` Would tag \`${wouldPublish}\`.` : ""}`, "");
  out.push(`Stack \`${short(prepared.stackSha)}\` (on \`${prepared.oldBase}\`). The server does not use this build.`, "");
  if (prepared.unmatched.length) {
    out.push("**Ledger subjects not found in the stack** (fix the release-track block):", "");
    for (const { row, subject } of prepared.unmatched) out.push(`- row ${row}: ${subject}`);
    out.push("");
  }
  const dropped = prepared.dropRows ?? [];
  out.push(dropped.length ? `Left out (upstream already has their \`ancestor\` commit; the release track drops them at the first tag with it): rows ${dropped.join(", ")}.` : "No row left out: upstream has no row's `ancestor` commit yet.", "");
  out.push("### Rebase", "");
  out.push(rebase.ok ? `Clean. Candidate \`${short(rebase.sha)}\`.` : `${rebase.conflicts.length} patch(es) no longer apply.`, "");
  if (warnings.length) {
    out.push("### Early warnings (the release track is not affected yet)", "");
    for (const warning of warnings) {
      const where = warning.upstreamCommit
        ? `upstream commit \`${short(warning.upstreamCommit.sha)}\` ${warning.upstreamCommit.subject}`
        : `upstream range \`${short(warning.upstreamRange?.from)}..${short(warning.upstreamRange?.to)}\``;
      if (warning.cause === "depends-on-broken-patch") {
        out.push(`- patch ${warning.row ?? "?"} (\`${short(warning.commit)}\` ${warning.subject}): does not apply without ${warning.dependsOn.join(", ")}, which broke first`);
        continue;
      }
      const what = warning.cause === "conflict" ? `conflicts in ${warning.files.map((file) => `\`${file}\``).join(", ")}` : `${warning.regressions} gate regression(s)`;
      out.push(`- patch ${warning.row ?? "?"} (\`${short(warning.commit)}\` ${warning.subject}): ${what}; broken by ${where}`);
    }
    out.push("");
  }
  out.push("### Gate", "", `Result: ${gate}${gateReport ? `, verdict \`${gateReport.verdict}\`` : ""}.`);
  summary(out.join("\n"));
  if (!published && !wouldPublish) process.exitCode = 1;
}

function tagMessage() {
  process.stdout.write(mainTagMessage({ tag: values.tag, upstream: values.upstream, stack: values.stack, runUrl: values["run-url"] }));
}

const commands = { detect, prepare, "next-tag": nextTag, "tag-message": tagMessage, report };
if (!commands[command]) throw new Error("usage: main-cli.mjs detect|prepare|next-tag|tag-message|report ...");
commands[command]();

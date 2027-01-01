# Patch gate (`ci/patch-gate`)

This branch exists only on our fork, `rob-mur/paperclip`. Never push it upstream.
It holds the workflow `.github/workflows/patch-gate.yml`. That workflow runs its lanes through
`.github/workflows/patch-gate-lanes.yml`. That workflow judges
only what our patches change, so upstream's existing failures never block us.

## What it runs

`rob/patches` is an upstream stable tag plus one commit per patch. The ledger
on that branch is `PATCHES.md` (the rules) and `fork-patches/` (one file per
patch). The gate checks out these trees:

- **base**: the newest stable `vX.Y.Z` tag in the stack's history. For an
  upstream port (see below), the stack's merge-base with upstream `master`.
  The fork does not carry upstream's tags, so the gate fetches them from
  upstream before it plans (MAC-1544).
- **base + patches 1..k**: one tree for each patch, in stack order. The last
  one is the whole stack. A commit that changes only the ledger is folded
  into the next patch and gets no tree of its own.

It runs upstream's PR checks from `pr-trusted.yml`, in 18 lanes
(see `patch-gate/lanes.mjs`):

- `policy`: upstream's static source checks, one result per step. Upstream
  has no linter, so these checks stand in for lint.
- `typecheck`: `scripts/ci-typecheck-lane.mjs --full`, one result per task,
  plus each TypeScript error.
- `server-1of8` … `server-8of8`, `chat`, `workspaces-a`, `workspaces-b`,
  `workspaces-c`: the general test matrix that upstream runs on hosted runners.
- `serialized-1of4` … `serialized-4of4`: the serialized server tests.

It records each test's result with upstream's own CI-profile reporters
(`PAPERCLIP_CI_PROFILE=true`). The upstream code is not changed.

The gate does not run the heavy e2e, eval, runner and release jobs. Every job
summary lists what it skipped (`SKIPPED` in `lanes.mjs`).

## Pass or fail

The gate fails only on a check that passes on base and fails with the patches.

| On base | With patches | Result |
| --- | --- | --- |
| passed | failed | **regression** |
| failed | failed | already broken upstream: ignored |
| not present | failed | **regression** if the patches touch the file, else listed as unverified |
| passed | not run | listed as not run (for example, an earlier failure stopped the lane) |

These kinds of check are compared:

- Tests and test files.
- Policy steps.
- Typecheck tasks.
- The exit code of each lane.

**Findings.** Type errors are compared by file, error code and message. Line
numbers are not part of the match. Any new type error is a regression.
A new policy finding is a regression in two cases:

- It is on a line that our patches change. A finding without a line number
  counts when it is in a file that our patches touch.
- That policy check passed on base.

**Which trees run which lanes.** To keep the Actions load small, the gate
runs in stages. A green stack needs only 18 lane jobs (base comes from the cache):

1. **First pass.** Every lane runs on base (unless cached) and on the whole
   stack. Earlier prefixes do not run yet.
2. **Triage.** The `Triage` job compares the whole stack with base. Each lane
   with a new failing check is picked for reruns.
3. **Reruns (flaky tests).** The `Reruns` job runs each picked lane twice more on
   the whole stack (`CONFIRM_ATTEMPTS` in `compare-lib.mjs`). A test, test
   file, policy step or typecheck task counts only if it failed in the first
   pass and in every rerun. If it passes once, it is flaky: the summary lists
   it with 🎲 and it does not count. A failed lane exit code counts if the lane
   has a real failing test. It also counts if the first run and every rerun
   fail for the same reason with no new failing test: a crash, or a stall in
   the same files. A rerun that fails for another reason (another test, or a
   stall in another file) does not confirm it (MAC-1783). The summary lists
   each run's cause. Type errors and policy findings come from static
   checks, so they are not rerun.

   **Stalls.** Upstream's stalled-file reporter stops a vitest run when a file
   makes no progress for 8 minutes, and names the file. The lane records it in
   `stalled`. `native-codex-runner.integration.test.ts` compiles the Runner in
   its `beforeAll` (6 to 8.5 minutes on hosted runners, limited by the test to
   600 s for cargo and 660 s for the hook), so the gate sets the cutoff to 12
   minutes (`PAPERCLIP_VITEST_FILE_STALL_MS`). The test's own limits decide.

   **Shard neighbours.** Upstream splits the server and serialized suites
   into shards by test file. A patch that adds a test file moves other files
   to other shards, so an upstream test can run beside other files on the
   stack than on base. A test that is sensitive to load (for example, one that
   measures CPU time) can then fail without any fault in the patch (MAC-1403).
   So when a lane fails on a test in a file the patches do not touch, and the
   lane ran other files on the stack than on base, `Reruns` also runs that
   lane twice on base with the stack's files for the shard. It uses
   upstream's test selection manifest (`PAPERCLIP_CI_TEST_SELECTION`). Test
   files that only the stack has are left out. If the test fails in a base
   rerun too, its neighbours cause the failure: the summary lists it with 🔀
   and it does not count. It counts only if it passes in each base rerun.

   The base rerun also starts the files in the order the stack lane started
   them. Each task lane records that order in `fileOrder`, from upstream's
   CI-profile records. Upstream's selected-files runner
   (`scripts/ci/run-selected-vitest.mjs`) would otherwise run them in glob
   order, while the stack lane's vitest sorts them by size. Some tests get
   much slower late in a lane: `issues-checkout-run-and-queued-comment-query-plan.test.ts`
   took 3 to 7 s early and timed out at 90 s late, so base passed it and the
   stack did not (MAC-1783). `file-order-preload.mjs` sets the order. It is
   loaded with `NODE_OPTIONS=--import` and replaces vitest's
   `BaseSequencer.sort` only in the `run-selected-vitest.mjs` process, and
   only when `PAPERCLIP_GATE_FILE_ORDER` names the order file. No upstream
   file changes.
4. **Bisect.** Each regression that is still real has an open range: the
   prefixes after the last one known not to show it (base at first) up to
   the first one known to show it (the whole stack at first). The gate runs
   up to 4 rounds (`Bisect plan` then `Bisect`, `Bisect plan 2` then
   `Bisect 2`, and so on). Each round probes up to 6 prefixes spread over
   each open range, so a range shrinks about 7 times per round: 4 rounds
   name the patch in a stack of up to 2401 patches, and 107 patches take 3.
   A round with no open range runs no jobs. A probe runs only the lane where
   the regression failed on the whole stack, not every shard of its group.
   A sharded lane runs the files the whole stack ran in that shard, plus any
   file it stalled in, as one shard (the same selection as a base rerun with
   the stack's files), so a test that sat in another shard on an earlier
   prefix still runs (MAC-1838). Every round keeps to one matrix: with many
   open ranges it probes fewer prefixes in each.
5. **Attribution.** A regression belongs to the first prefix of its range
   once the range is one prefix wide. The summary names that patch. A lane
   exit code is blamed on a prefix only if a real failure in that lane
   appears there too.
   A patch is not blamed when the tree before it passed the lane with the
   same files and the patch changes only test files the lane does not run:
   the lane ran the same code on both trees. The regression does not count,
   and the summary lists it with 🎲 and the reason. A change to any other
   file could be imported by the lane, so it keeps the blame. A run that a
   stall or crash stopped early counts as the same files when every file it
   ran also ran on the tree before, and the patch adds, removes and renames
   no file (`patchMovedFiles` in the plan) (MAC-1783).

Limit: a regression that one patch adds and a later patch removes is not
seen, because the gate judges the stack we ship. The bisect finds a patch
where the regression appears, not always the first one: if a regression
comes, goes and comes back, it can name a later patch. Prefix trees that no
probe ran show `not-run`.

If a rerun result is missing, the regression still counts and the verdict is
`incomplete`. This includes a base rerun with the stack's files. If the
bisect cannot narrow a regression to one patch (its rounds ran out, or a
probe left no result), the regression still counts, and the summary lists it
under "Not narrowed to one patch" with the range of patches and the patches
the bisect did not check.

**Missing lanes.** If a lane result is missing (for example, a job crashed),
the verdict is `incomplete`. The gate does not pass.

## Output

- A job summary on the `Compare with base` job.
- The `patch-gate-report` artifact, which holds `patch-gate-report.json`
  (schema `patch-gate.report@1`). It has these fields:
  - `ok`, `verdict`
  - `culprits`: the patch index, SHA, subject and number of regressions
  - for each tree: `status` (`pass`, `regressed`, `incomplete` or
    `not-run`), `lanesRun`, `regressions`, `introduced`, `unverified`,
    `notRun`, `failingOnBoth`
  - `unresolved`: each regression the bisect did not narrow to one patch,
    with `from` and `to` (its patch range) and `unchecked` (the patches in
    that range no probe ran)
  - `skipped`, `runUrl`
- One `lane-<tree>-<lane>` artifact per lane, with `result.json`
  (`patch-gate.lane@1`) and the full `lane.log`. Bisect probes upload
  `lane-<tree>-<lane>-r<round>`. Reruns upload `confirm-<tree>-<lane>-<n>`.
- The report also has `phase`, `confirmed`, the `toConfirm` and `toBisect`
  lanes, and for the whole stack the `flaky` list with each rerun's result
  and the `partition` list (failing on base too with the stack's shard files)
  with each base rerun's result in `baseAttempts`.
- A base rerun with the stack's files uploads `confirm-base-<lane>-<n>`. Its
  `result.json` has `filesFrom` (the stack tree, the files it left out, and
  `ordered`: whether it ran them in the stack's order), and the artifact has
  the `selection.json` manifest and the `file-order.json` it ran.

## Quality gates

The quality gates judge each patch on its own: the lines it changes, against
the tree before it (base + patches 1..k-1 for patch k). They are reported in
their own job, `Quality report`, and artifact `patch-quality-report`. A
quality finding does not change the regression verdict above. A failed
`Quality report` fails the gate's run, but the release and main tracks ship
on the verdict alone (the gate's `verdict` output).

| Gate | Pass when | Where |
| --- | --- | --- |
| Tests | The patch adds or changes a test file, or a commit has `No-test-reason:` | `plan` job |
| Coverage | At least 80% of the changed executable lines run in the patch's tests (see below). A changed file that no test loads counts as uncovered | `quality` job |
| Mutation | Stryker, on the changed lines only: at least 80% of the mutants that a test runs are killed. Survivors and uncovered mutants are listed | `quality` job |
| Semgrep | `semgrep scan --config p/default --baseline-commit <tree before>` finds nothing new | `quality` job |
| Size | At most 300 changed lines and 10 upstream files (the ledger and new files do not count). Above that, a `Size-reason:` trailer turns the fail into a warning | `plan` job |
| Trailers | The patch has `Upstream:` (or `Backport-of:`) and `Remove when:`. A `fixup!` commit uses the trailers of the patch it fixes | `plan` job |
| Upstream rules | No internal ticket ids (`MAC-123`) in commit messages, no added code comments, and no code file that goes from under 1,000 lines to over 1,000. These are upstream's PR rules (`CONTRIBUTING.md`). Upstream has no DCO and no commit message format | `plan` job |

A step that changes only the ledger is not a patch: its trailer, test and
rule gates are `n/a`.

An upstream port is one of our patches on upstream `master`, made for an
upstream PR. Its commits must not carry our trailers. Run the gate on it with
`-f upstream-port=true`: Trailers is then `n/a`, and fails only when a commit
carries `Upstream:`, `Backport-of:` or `Remove when:`. A base on `master` alone
does not mark a port, because `rob/patches-main` also sits on `master` and
keeps its trailers.

The patch's tests are the test files it adds or changes, and the tests named
after a changed source file (`foo.ts` -> `foo.test.ts`, `foo.ssh.test.ts`), in
the vitest project that holds each file. For each project the `quality` job
writes `vitest.patch-gate.config.mts`, which keeps that project's own config
but runs only those tests. Coverage and Stryker both use it, one run per
project, and the results are merged. `vitest related` is not used: from the
root workspace it runs every suite that imports a changed file, which for a
shared module is most of the repo and does not finish in time.

Test files written for `node:test` cannot run under vitest. They form one
more group, run with `node --test --experimental-test-coverage` for coverage
and with Stryker's command runner for mutation. The command runner runs the
whole group for each mutant and cannot mark a mutant as not covered.

A changed source file that no test loads has no lcov record. Its changed lines
count as uncovered, except blank lines, comments, closing brackets and
TypeScript type declarations (interfaces, type aliases, `import type`), which
emit no code.

Stryker stops when one of these tests already fails before mutation. The
`quality` job deletes, in its throwaway checkout, the test files that failed in
the coverage run, then runs Stryker. The result lists them as
`excludedFailingTests`.

Stryker's test runners each run in a PID namespace and session of their own
(`patch-gate/isolated-node`). A mutant can break the condition that picks which
process to signal. Patch "Share one SSH connection per host" has mutants that
end in `kill(-1, SIGKILL)` or `kill(0, SIGKILL)`, which killed the GitHub
runner's agent: the job was lost an hour later with no log and no result
(MAC-4118). Never run the
mutation step on a shared machine without this isolation.

## Base cache

Base results are cached once for each tag. The cache key is
`patch-gate-base-v2-<base sha>-node<version>-<hash of lanes.mjs, run-lane.mjs, parse.mjs>`.
A change to how lanes run or how results are read therefore runs base again.
The plan job records the exact Node version it ran on, and every lane of
that run installs the same version. Base and patched trees therefore always
run on one Node, and a new runner image with a newer Node 24 runs base
again instead of reusing old results.
A base run is cached only when all of its lanes produced a result.

## Running it

```sh
gh workflow run patch-gate.yml --repo rob-mur/paperclip --ref ci/patch-gate \
  -f stack=rob/patches            # optional: -f base=v2026.1207.0

# An upstream port: our patch on an upstream master commit
gh workflow run patch-gate.yml --repo rob-mur/paperclip --ref ci/patch-gate \
  -f stack=<port branch> -f upstream-port=true   # optional: -f base=<master sha>
```

With no `base`, an upstream port is based on its merge-base with upstream
`master`, fetched at run time. It is never based on the newest stable tag:
`master` is thousands of commits past that tag, and planning that range ran
out of memory after 8 minutes (MAC-1224).

Only one gate runs at a time. GitHub Free runs at most 20 jobs at a time for
the whole account, and one gate has about 40 lane jobs. On 2026-12-12, twelve
gates dispatched at once held every slot for hours, and fork PR CI waited
behind them (MAC-969). Two limits enforce this:

- Dispatched and pushed gates, the Release track and the Main track share one
  concurrency group, `patch-gate-slot`, with `queue: max`. A run made while
  another holds the slot waits as `pending` and starts when the slot frees,
  first in, first out. Nothing is refused or dropped, so dispatch the gate
  once and wait for its run to end (MAC-1205). GitHub keeps up to 100 runs in
  the queue and cancels a run made when it is full. A gate called by a track
  uses a group of its own, since the track already holds the slot.
- One gate holds at most 10 job slots: lanes run at most 6 at a time and
  quality jobs at most 4 (`max-parallel`). The other 10 stay free for fork PR CI.

A push to `ci/patch-gate` runs the gate on `rob/patches` too. To test the gate
itself, run `node --test patch-gate/patch-gate.test.mjs`.

## Release track

`.github/workflows/release-track.yml` moves `rob/patches` onto a new upstream
stable tag. The code is in `release-track/`, and its tests run at the start
of each run.

1. **Find the tag.** It takes the newest upstream `vX.Y.Z` tag. Canaries and
   betas never match. If the stack is already on that tag and no `tag` input
   was given, the run stops and stays green.
2. **Removal checks.** Each patch has its own file on the stack,
   `fork-patches/<row>.md`, with a `release-track` block that gives its check.
   The file name is the row's name in the reports, so no two patch PRs edit
   the same lines (MAC-3909). An `ancestor` check passes when the tag
   contains the named upstream commit. A `test` check copies our test files
   onto a clean checkout of the tag and runs them there with vitest; it
   passes only when at least one test ran and none failed. A `manual` check
   is left to the weekly fork check. A row whose check passes is
   dropped, and its file goes with it.
3. **Rebase.** It replays the stack onto the tag in a scratch worktree, then
   pushes the result to `release-track/candidate`. Merges flatten into one
   line, each `fixup!` commit folds into its patch (a conflict only in
   the ledger or the pins between a patch and its fixup resolves as below,
   so the fold does not fall back to the patch without its fixup), a commit
   that upstream
   already has drops out, and commits that change only the ledger give way
   to one ledger commit at the end. Upstream's SDK public input pins
   (`tests/runner-e2e/source-sdk-public-inputs.json`) are generated, so a
   conflict only in them keeps the side already replayed. Before the ledger
   commit, the replay reruns
   `node tests/runner-e2e/source-sdk-public-inputs.mjs <HEAD> --write` and
   commits the pins if they changed. A conflict in the pins and in another
   file still stops the patch. On a conflict, it bisects the upstream
   first-parent range to find the upstream commit that broke the patch.
   The bisect probes only whether the patches apply, so they skip the pins
   rerun: upstream's pins script refuses to run on an upstream commit whose
   `pnpm-lock.yaml` is not reviewed by `tests/runner-e2e/report-lock.json`.
4. **Gate.** It calls the patch gate on the candidate, with the tag as base.
5. **Ship.** If the rebase is clean and the gate's regression verdict is `pass`, it moves the stack to
   the candidate (`--force-with-lease` on the SHA it started from) and pushes
   the annotated tag `v<version>-rob.<n>`. A dry run stops before this push.

The run fails when nothing ships, so a red run always needs a look. The
`release-track-report` artifact (`release-track.report@1`) and the job summary
name the dropped rows, the conflict and its upstream commit, and the gate
result. The gate's own report names the patch behind a regression.

When the tag is the one the stack already sits on, no upstream commit is to
blame for a conflict, and the report says so. It lists the fixups that touch
the files in conflict.

The server does not update by itself. After a ship, the Paperclip Maintainer
deploys the tag with `deploy-paperclip.sh` from `immich-config` and checks
health. After a failure, it opens a fix task from the report.

A push to `ci/patch-gate` that changes the release track runs a dry run of
`rob/patches` onto the tag it already sits on. That run also tests the track
itself.

GitHub runs `schedule` triggers only on the default branch, which mirrors
upstream. So the Paperclip Maintainer's daily routine starts the run:

```sh
gh workflow run release-track.yml --repo rob-mur/paperclip --ref ci/patch-gate
gh workflow run release-track.yml --repo rob-mur/paperclip --ref ci/patch-gate \
  -f tag=v2026.1207.0 -f dry_run=true   # a dry run on a given tag
```

The workflow pushes with the deploy key in the secret
`RELEASE_TRACK_DEPLOY_KEY`, because the `GITHUB_TOKEN` cannot push commits
that change `.github/workflows`, and the stack has one.

### Replay check on patch PRs

A `fixup!` commit can edit lines that a later patch added, or lines next to
them. The PR then merges cleanly, but the fixup no longer folds into its patch
and the next rebase stops (MAC-3989). So each PR to `rob/patches` runs
`cli.mjs check` on the merged result, from
`.github/workflows/stack-replay.yml` on that branch. It replays the stack onto
its own base tag and fails on a conflict. The job summary names the commit, the
files and the fixups behind it.

A fixup of an earlier patch can also remove a line that a later patch adds. That
replays with no conflict, but the later patch adds the line again and the fixup
is lost (MAC-4023). So the check also fails when the replayed files differ from
the stack, and names them. It leaves out the ledger and the SDK pins, which the
track writes itself.

The workflow file is on `rob/patches` because
GitHub reads a `pull_request` workflow from the PR's merge commit. The code
stays here.

The check sees `rob/patches` as it was when the PR's run started. If another PR
merged since, run it again before you merge. To run it by hand on a checkout of
the stack that has the upstream tags:

```sh
node <ci/patch-gate checkout>/release-track/cli.mjs check --stack HEAD
```

## Main track

`.github/workflows/main-track.yml` does what the release track does, onto the
tip of upstream's default branch (`master`) instead of a stable tag. It gives
the owner a build of upstream's newest work with our patches, and it warns
early when upstream work is about to break a patch, before that work reaches
a stable tag. The code is in `release-track/main.mjs` and
`release-track/main-cli.mjs`.

1. **Find what changed.** It fetches upstream `master`. If the newest main tag
   was built from the same upstream commit and the same `rob/patches`, the
   run stops and stays green.
2. **Rebase.** It replays `rob/patches` (from its stable base tag) onto the
   upstream commit, the same way as the release track. Of the removal
   checks it runs only the `ancestor` ones, against the upstream commit. A
   row whose commit upstream already has comes out of the replay: the release
   track drops it from the first stable tag with that commit, so the main
   build is what that release will be. `test` and `manual` checks run only on
   the release track. The report lists the rows left out. A patch that conflicts
   comes out of the replay and the replay goes on, so one run names every
   broken patch. Each gets the upstream commit that broke it, from a bisect
   over the upstream first-parent range. A patch that does not apply even on
   its old base once an earlier broken patch is out is marked
   `depends-on-broken-patch`, not blamed on upstream.
3. **Gate.** If no patch conflicts, it pushes the candidate to
   `main-track/candidate` and calls the patch gate with the upstream commit as
   base.
4. **Publish.** If the gate's regression verdict is `pass`, it force-pushes the candidate to
   `rob/patches-main` and pushes the annotated tag
   `v<version>-main.<short upstream sha>-rob.<n>`, for example
   `v2026.1211.0-main.1943c69-rob.1`. The version is that of the newest
   upstream canary tag in the commit's history (the stable version upstream is
   heading for), or the date when there is none. The tag's annotation records
   the upstream commit and the stack it was built from.

The server never takes this build by itself. To switch, point the
`paperclip-src` input in `immich-config`'s `flake.nix` at the tag, run
`nix flake update paperclip-src`, fix the pnpm hash if the build asks, and run
`deploy-paperclip.sh`. Only the owner decides that.

The run fails when nothing is published. The `main-track-report` artifact
(`main-track.report@1`) has one entry in `warnings` for each broken patch:
its ledger row, `cause` (`conflict`, `depends-on-broken-patch` or `gate`), the
commit, and either `upstreamCommit` or, for a gate regression,
`upstreamRange` (from the last published main build to this one). The
Paperclip Maintainer's daily routine opens one early-warning task for each
`conflict` or `gate` warning, unless a task for that patch is still open. A
`depends-on-broken-patch` warning gets no task of its own: it goes away, or
turns into a real conflict, once the patch it builds on is fixed.

```sh
gh workflow run main-track.yml --repo rob-mur/paperclip --ref ci/patch-gate
gh workflow run main-track.yml --repo rob-mur/paperclip --ref ci/patch-gate \
  -f always=true -f dry_run=true   # a dry run even if nothing changed
```

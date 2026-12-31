# Local patches on this fork

This fork runs Paperclip on our own server. Branch `master` mirrors upstream
`paperclipai/paperclip` and carries nothing of ours. Branch `rob/patches` is an
upstream stable release tag with our patches on top, one commit per patch.
The server runs `rob/patches`. Branch `rob/patches-main` is the same patches on
upstream's newest `master`; the server does not run it (see "Following
upstream main").

## Rules

The goal: stay close to stock. Each patch fixes a bug or gives us something our
use cases need, and each one follows an upstream issue or PR, so we know when it
can come out. There is no limit on the number of patches, and the count is never
a reason to ask the owner (owner, 2026-12-09, MAC-357; again 2026-12-30,
MAC-3779). Assess each patch on its own with the entry rules below.

The Paperclip Maintainer agent does these without asking the owner: merge
fork PRs, rebase `rob/patches`, drop patches that upstream has fixed, and tag,
drain, deploy or roll back (owner, 2026-12-10, MAC-490).

### Entry rules

A patch goes in only when all of these are true:

1. **It is a bug fix, or our use cases need it.** If it is neither, leave it
   out. Something our use cases need that is not a bug fix goes in as a carried
   feature (see below).
2. **A bug fix follows an upstream issue about this bug.** A mention on another
   issue is not enough. The patch can go in as soon as that issue is filed.
   There is no wait for upstream first (owner, 2026-12-10, MAC-513).
3. **Its removal rule is a test.** `Remove when:` names a check that can pass
   on a later upstream tag without our commit.

A patch that meets these rules goes in without asking the owner (owner,
2026-12-30, MAC-3779).

### Carried features

We carry a feature or permission when our use cases need it (owner,
2026-12-09, MAC-357; 2026-12-30, MAC-3779). Each carried feature:

- names the use case that needs it in its patch file,
- has an upstream PR that proposes it. The owner's word on the feature also
  approves that PR (owner, 2026-12-10, MAC-490). If the feature went in without
  the owner's word, ask before you open the PR, and
- comes out when upstream merges that PR or an equal change, or when the
  owner drops it.

If upstream closes the PR or says it will not take the feature, the owner
decides whether we keep it.

### Commits

- Each patch is one commit. Its message has two trailers:
  - `Upstream:` the upstream issue or PR.
  - `Remove when:` the exact condition that lets us drop it.
- Patches that make the same kind of change for the same reason share one
  commit, for example routes added to the bridge allowlist. Its `Remove when:`
  lists each part. When upstream fixes one part, edit the commit to take that
  part out. Drop the commit when no part is left.
- A backport is a cherry-pick of a fix that upstream has already merged. Its
  commit has a `Backport-of:` trailer with the upstream PR, and its
  `Remove when:` is the first upstream stable tag that contains that PR.
- Nothing from this fork goes upstream without the owner's word on that exact
  item.

### Checks

- The Paperclip Maintainer checks the patches each week: each patch's upstream issue or PR,
  each `Remove when:` condition, and whether a new upstream stable tag is out.
  It reports what changed to the owner.
- If upstream closes a patch's issue as "won't fix", or changes the design, the
  owner decides whether the patch stays.
- Soft signal, not a gate: if a rebase has conflicts in more than 2 patches,
  the owner reviews the whole list. The number of live patches is for reports
  only. Count them (backports left out) with:
  `git log --format=%B --invert-grep --grep='^Backport-of:' <tag>..rob/patches | grep -c '^Remove when:'`

## Following upstream

The release track does this. It is the `release-track.yml` workflow on branch
`ci/patch-gate`, and its README there explains each step. The Paperclip
Maintainer's daily routine starts it once a day.

1. **Find a new tag.** The track takes the newest upstream stable tag
   (`vX.Y.Z`, never a canary or a beta). If `rob/patches` is already on that
   tag, the run stops there.
2. **Check each `Remove when:`.** The `release-track` block in each
   patch's file gives its check:
   - `ancestor`: the patch can go when the tag contains that upstream commit.
   - `test`: the track copies our test files onto the clean tag and runs
     them. The patch can go when they pass there without our commit.
   - `manual`: no automatic check. The weekly fork check looks at it.

   A patch whose check passes is dropped: its commits and its file leave the
   stack.
3. **Rebase.** The track replays the stack onto the tag on the branch
   `release-track/candidate`. Merges flatten into one line, each `fixup!`
   commit folds into its patch, and commits that change only the ledger
   (this file and `fork-patches/`) are replaced by one ledger commit at the
   end. Upstream's SDK public input
   pins (`tests/runner-e2e/source-sdk-public-inputs.json`) are generated:
   the track keeps upstream's side of a conflict in them, then reruns
   `source-sdk-public-inputs.mjs --write` and commits the result before the
   ledger commit. A patch that changes `packages/shared/src` or the plugin
   SDK does not need to merge the pins by hand. Rebase, not merge, so the
   patches stay a short list that is easy to read and to drop:
   `git log <tag>..rob/patches`.
4. **Gate.** The patch gate runs on the candidate with the tag as its base.
5. **Ship.** If the rebase is clean and the gate passes, `rob/patches` moves
   to the candidate and gets the tag `v<upstream version>-rob.<n>`, for
   example `v2026.1207.0-rob.1`. The Paperclip Maintainer then deploys it with
   `deploy-paperclip.sh` and checks the server's health. The server does not
   update by itself.
6. **Stop on a failure.** On a conflict or a gate failure, `rob/patches`
   stays where it is. The run report names the patch, the upstream commit
   that broke it (a bisect over the upstream range) and the gate output. The
   Paperclip Maintainer opens a fix task from it. If the fix changes what a
   patch does, the owner decides.

When you add or change a patch, keep the block in its file in step: the
commit subjects and the check. A subject that is not in the stack shows up in
the run report.

### One gate at a time

Dispatch at most one patch gate at a time, upstream ports included, and wait
for it to end before you dispatch the next. GitHub Free runs at most 20 jobs
at a time for the whole account, and one gate has about 40 lane jobs. On
2026-12-12, twelve upstream-port gates dispatched at once held every slot for
hours, and fork PR CI waited behind them (MAC-969). The gate now refuses a
dispatch while an older gate, release track or main track run is queued or in
progress, and one gate holds at most 10 job slots (MAC-970, README on
`ci/patch-gate`, "Running it").

## Following upstream main

The main track gives the owner a build of upstream's newest work with our
patches, and it warns us when upstream work is about to break a patch, before
that work reaches a stable tag. It is the `main-track.yml` workflow on branch
`ci/patch-gate` (README there, "Main track"). The Paperclip Maintainer's
daily routine starts it once a day, after the release track.

1. **Rebase.** The track replays `rob/patches` onto the tip of upstream
   `master`, the same way as the release track. Of the removal checks it runs
   only the `ancestor` ones: a patch whose upstream commit is already on
   `master` is left out of the main build, as the release track will drop it
   from the first stable tag with that commit (MAC-1035). It drops nothing
   from `rob/patches`: patches come out only on the release track. If upstream and `rob/patches` have not
   changed since the last main build, the run stops there.
2. **Gate.** The patch gate runs on the result, with the upstream commit as
   its base.
3. **Publish.** If no patch conflicts and the gate passes, the result goes to
   `rob/patches-main` and gets the tag
   `v<version>-main.<short upstream sha>-rob.<n>`, for example
   `v2026.1211.0-main.1943c69-rob.1`. `<version>` is the stable version
   upstream is heading for (from its newest canary tag), or the date.
   **The server does not take this build.** It stays on `rob/patches` until
   the owner says otherwise.
4. **Warn.** For each patch that conflicts or regresses, the Paperclip
   Maintainer opens one early-warning task with the upstream commit that broke
   it (for a gate regression, the upstream range since the last main build).
   It opens no second task for a patch while one is still open. A patch that
   fails only because a broken patch it builds on was taken out gets no task
   of its own; the run report lists it. These tasks
   do not block the release track: it hits the same break only when a stable
   tag contains the upstream commit.

## Current patches

Each patch has its own file in `fork-patches/`. (`patches/` is taken: it holds
upstream's pnpm patches.) No list of the patches is kept by hand, so two open
PRs that each add a patch never edit the same lines (MAC-3909). To list them:

`grep -m1 '^# ' fork-patches/*.md`

### Adding a patch

Add `fork-patches/<slug>.md` in the patch's own commit. Take the slug from what
the patch does, for example `usage-link-in-more.md`. Give it no number: the
file name is the patch's name in the track reports and in other files. Files
that start with a number were rows of the old table, so "row 45" or "patch 45"
is `fork-patches/45-….md`.

The file has these parts:

    # <what the patch does>

    <"Bug fix." or "Carried feature.", what changes, why we need it, our tasks>

    ## Upstream

    <the upstream issue or PR>

    ## Remove when

    <the exact condition that lets us drop it>

    ## Removal check

    ```release-track
    {
      "subjects": ["<subject of the patch's commit>"],
      "check": { "kind": "manual", "note": "<what to check by hand>" }
    }
    ```

The track reads the `release-track` block. `check` is one of:

- `{ "kind": "ancestor", "commit": "<upstream sha>" }`
- `{ "kind": "test", "files": ["<test file>"], "name": "<test name pattern>" }`
- `{ "kind": "manual", "note": "<what to check by hand>" }`

### Carried features' upstream PRs

Each carried feature gets an upstream PR. The owner's word on the carried
feature also approves its upstream PR (owner, 2026-12-10, MAC-490). The
file's "Upstream" part changes to that PR when it is open.

### Planned at the next rebase

Owner, 2026-12-09, MAC-357:

- Rows 2, 6, 38 and 41 become one "bridge allowlist additions" commit (rows
  38 and 41 added 2026-12-16, MAC-186, MAC-1708).
- Row 12's commit gets its `Upstream:` and `Remove when:` trailers, and its
  empty-state text change on the Installed plugins tab comes out. That change
  is not a bug fix.

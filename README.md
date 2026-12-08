# Patch gate (`ci/patch-gate`)

This branch exists only on our fork, `rob-mur/paperclip`. Never push it upstream.
It holds one workflow, `.github/workflows/patch-gate.yml`. That workflow judges
only what our patches change, so upstream's existing failures never block us.

## What it runs

`rob/patches` is an upstream stable tag plus one commit per patch (see
`PATCHES.md` on that branch). The gate checks out these trees:

- **base**: the newest stable `vX.Y.Z` tag in the stack's history.
- **base + patches 1..k**: one tree for each patch, in stack order. The last
  one is the whole stack. A commit that changes only `PATCHES.md` is folded
  into the next patch and gets no tree of its own.

On each tree it runs upstream's PR checks from `pr-trusted.yml`, in 18 lanes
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

**Attribution.** For each prefix k, the regressions that are new since prefix
k-1 belong to patch k. The summary names that patch. The gate fails if any
prefix has a regression against base.

**Missing lanes.** If a lane result is missing (for example, a job crashed),
the verdict is `incomplete`. The gate does not pass.

## Output

- A job summary on the `Compare with base` job.
- The `patch-gate-report` artifact, which holds `patch-gate-report.json`
  (schema `patch-gate.report@1`). It has these fields:
  - `ok`, `verdict`
  - `culprits`: the patch index, SHA, subject and number of regressions
  - for each tree: `status`, `regressions`, `introduced`, `cleared`,
    `unverified`, `notRun`, `failingOnBoth`
  - `skipped`, `runUrl`
- One `lane-<tree>-<lane>` artifact per lane, with `result.json`
  (`patch-gate.lane@1`) and the full `lane.log`.

## Base cache

Base results are cached once for each tag. The cache key is
`patch-gate-base-v1-<base sha>-<hash of lanes.mjs, run-lane.mjs, parse.mjs>`.
A change to how lanes run or how results are read therefore runs base again.
A base run is cached only when all of its lanes produced a result.

## Running it

```sh
gh workflow run patch-gate.yml --repo rob-mur/paperclip --ref ci/patch-gate \
  -f stack=rob/patches            # optional: -f base=v2026.1207.0
```

A push to `ci/patch-gate` runs the gate on `rob/patches` too. To test the gate
itself, run `node --test patch-gate/patch-gate.test.mjs`.

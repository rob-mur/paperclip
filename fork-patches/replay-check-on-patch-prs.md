# Fail a patch PR when the stack no longer replays onto its own tag

Fork tooling, CI only. A `fixup!` commit can edit lines that a later patch added. The PR merges cleanly, but the release track can no longer fold the fixup into its patch, and the next rebase stops. This happened three times, and each repair was a force push (MAC-1566, MAC-2401, MAC-3972). `.github/workflows/stack-replay.yml` runs the release track's `cli.mjs check` from `ci/patch-gate` on each PR to `rob/patches`. The file must be on this branch, because GitHub reads a `pull_request` workflow from the PR's merge commit (MAC-3989)

## Upstream

None. Upstream has no patch stack, so there is nothing to propose

## Remove when

We stop carrying patches on `rob/patches`, or the release track no longer replays `fixup!` commits

## Removal check

```release-track
{
  "subjects": [
    "ci: check that a patch PR keeps the stack replayable"
  ],
  "check": {
    "kind": "manual",
    "note": "Fork tooling: stays while the release track folds fixup! commits."
  }
}
```

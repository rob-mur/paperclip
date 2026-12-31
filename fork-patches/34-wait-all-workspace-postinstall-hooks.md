# Wait for all workspace postinstall hooks before failing replay

Bug fix, CI only. When one workspace postinstall hook fails, `replayWorkspacePostinstalls` (`scripts/replay-workspace-postinstall.mjs`) now waits for the other hooks to exit before it fails. Before, it returned while they still ran, so the `policy` CI test removed its temp folder under a live hook and failed at random with `ENOTEMPTY`, and fork PRs could not go green. Came in with fork PR #2 (row 12) on 2026-12-09 as a CI repair; row 12's change did not cause the bug, so it has its own row (MAC-1203). Owner's word on 2026-12-14 (MAC-1203)

## Upstream

[#24338](https://github.com/paperclipai/paperclip/issues/24338), filed 2026-12-09 by someone else; closed 2026-12-20. Fixed upstream by [#24411](https://github.com/paperclipai/paperclip/pull/24411) (`946d44bce7`, on `master` since 2026-12-20, in canaries only, in no stable tag yet), which makes the same change (`Promise.allSettled`). Our commit conflicts with it on `master` (MAC-2114)

## Remove when

Upstream waits for every workspace hook before it fails: `.github/scripts/tests/ci-dependency-cache.test.mjs` "replay-workspace-postinstall discovers repo hooks…" passes on the new tag with our `alpha-late` check and without this commit. Expected with the first stable tag that contains `946d44bce7` (`git merge-base --is-ancestor 946d44bce7 <tag>`): on upstream `master` `0f9786307d` the check passes without our commit, and fails on `946d44bce7^` (MAC-2114). Drop the commit then, do not port it. The release track runs test checks with vitest, which cannot run this `node:test` file, so its check is `ancestor` `946d44bce7` (MAC-2150)

## Removal check

```release-track
{
  "subjects": [
    "fix(ci): wait for all workspace postinstall hooks before failing replay"
  ],
  "check": {
    "kind": "ancestor",
    "commit": "946d44bce7"
  }
}
```

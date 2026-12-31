# Skip build output when syncing an SSH workspace to and from the host

Bug fix. SSH runs: workspace sync to and from the host skips build output (Git-ignored paths, and `node_modules`, `vendor`, `dist`, `build`, `out`, `coverage`, `.next`, `.turbo`, `.cache`, `target`, `.devenv`, `.direnv` outside Git checkouts) at any depth, including clones inside a plain issue folder and the project repositories of a plain workspace (review on the upstream PR, MAC-1167), so cargo `target/` dirs no longer fill the server disk (MAC-231). The scan runs Git with `core.fsmonitor` and hooks turned off, so a `.git` a run copied back cannot run a program on the server; a workspace that is a folder inside a checkout follows that checkout's Git rules; files the run newly tracks under a skipped path come back; and the restore sends its skip list to the host in a file, not in one command argument (review on the upstream PR, MAC-1957). Owner waived the week on 2026-12-09

## Upstream

[#24368](https://github.com/paperclipai/paperclip/issues/24368), filed 2026-12-09; fix in [#25019](https://github.com/paperclipai/paperclip/pull/25019), not merged (MAC-943)

## Remove when

Upstream SSH workspace sync skips Git-ignored paths and heavy build dirs in both directions: `ssh-fixture.test.ts` "keeps build output and Git-ignored paths out of SSH sync…" passes on the new tag without this commit

## Removal check

```release-track
{
  "subjects": [
    "Skip build output when syncing an SSH workspace to and from the host"
  ],
  "check": {
    "kind": "test",
    "files": [
      "packages/adapter-utils/src/ssh-fixture.test.ts"
    ],
    "name": "keeps build output and Git-ignored paths out of SSH sync in both directions, at any depth"
  }
}
```

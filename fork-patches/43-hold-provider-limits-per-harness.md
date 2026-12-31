# Hold provider limits per harness on the host's own sign-in

Bug fix. A provider usage limit on the host's own sign-in holds only runs on the same harness. Claude Code and Codex sign in to different accounts, so a Codex limit no longer cancels the agent's Claude runs with `provider_limit_wait`, and the reverse. Each limit or success row takes its harness from the adapter dispatch recorded when the run was claimed and, on the runner, the provider it ran (the same names as `aiRoutingHarness`). A row with no recorded harness applies to every harness, as before. Real case: a Codex limit held the Paperclip Maintainer's Claude runs for two hours on 2026-12-17 (MAC-1762, found on MAC-1699). Owner asked for the fix on 2026-12-17 (MAC-1699)

## Upstream

Issue [#25856](https://github.com/paperclipai/paperclip/issues/25856), filed 2026-12-17 (MAC-1762); owner's word 2026-12-17 (MAC-1762)

## Remove when

Upstream keys host-account limit evidence by harness: `provider-limit-harness.test.ts` passes on the new tag without this commit

## Removal check

```release-track
{
  "subjects": [
    "Hold provider limits per harness on the host's own sign-in"
  ],
  "check": {
    "kind": "test",
    "files": [
      "server/src/__tests__/provider-limit-harness.test.ts"
    ]
  }
}
```

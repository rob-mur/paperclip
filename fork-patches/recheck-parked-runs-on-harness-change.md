# Recheck parked provider-limit runs when the agent changes harness

Bug fix. When an agent changes harness, its runs parked in `provider_limit_wait` recheck at once instead of waiting for the old harness's reset. Upstream does this only when the saved AI connection changes, and on the host's own sign-in that stays empty. We switch agents between Claude and Codex, often because of a limit. The recheck starts the run only because `43-hold-provider-limits-per-harness.md` keeps a limit on its own harness; without that patch the recheck parks the run again. It is a separate patch because the open upstream fixes for that one do not release parked runs. MAC-4025, found on MAC-1763

## Upstream

Issue [#28297](https://github.com/paperclipai/paperclip/issues/28297), filed 2026-12-31 (MAC-4025)

## Remove when

Upstream rechecks parked provider-limit runs on a harness change: `provider-limit-harness-switch.test.ts` passes on the new tag without this commit

## Removal check

```release-track
{
  "subjects": [
    "fix(provider-limit): recheck parked runs when the agent changes harness"
  ],
  "check": {
    "kind": "test",
    "files": [
      "server/src/__tests__/provider-limit-harness-switch.test.ts"
    ]
  }
}
```

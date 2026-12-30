# Release a dead SSH run's lease from the pending_cleanup sweep

Bug fix. The pending_cleanup sweep releases the lease of a dead SSH run once the host confirms none of the run's processes remain, so a task blocked by "has not released its environment lease" can continue (MAC-373). Uses the verified stop from patch 4

## Upstream

[#15676](https://github.com/paperclipai/paperclip/issues/15676), open since 2026-10-09. PR [#25291](https://github.com/paperclipai/paperclip/pull/25291), stacked on #25072, opened 2026-12-15 (MAC-955), not merged

## Remove when

The SSH driver upstream cleans up a pending_cleanup SSH lease: `environment-run-lease-ownership.test.ts` "releases a stopped SSH run's lease…" passes on the new tag without this commit. If patch 4 is dropped first, rebuild this one on upstream's verified SSH stop

## Removal check

```release-track
{
  "subjects": [
    "Release a dead SSH run's lease from the pending_cleanup sweep"
  ],
  "check": {
    "kind": "test",
    "files": [
      "server/src/__tests__/environment-run-lease-ownership.test.ts"
    ],
    "name": "releases a stopped SSH run's lease while other runs use the same remote folder"
  }
}
```

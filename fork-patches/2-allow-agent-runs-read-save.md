# Allow agent runs to read and save instruction files through the bridge

Carried feature. Agent runs can read and save instruction files through the bridge (MAC-94). Owner waived the week on 2026-12-08 (MAC-111)

## Upstream

PR [#24373](https://github.com/paperclipai/paperclip/pull/24373), opened 2026-12-09; also listed under "Related problems" in [#24230](https://github.com/paperclipai/paperclip/issues/24230)

## Remove when

Upstream bridge allowlist has GET/PUT `/api/agents/:id/instructions-bundle[/file]`: `sandbox-callback-bridge.test.ts` allows them on the new tag without this commit

## Removal check

```release-track
{
  "subjects": [
    "Allow agent runs to read and save instruction files through the bridge"
  ],
  "check": {
    "kind": "test",
    "files": [
      "packages/adapter-utils/src/sandbox-callback-bridge.test.ts"
    ],
    "name": "permits the documented heartbeat surface and denies unrelated routes"
  }
}
```

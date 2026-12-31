# Let agent runs read agent commentary through the bridge

Bug fix. Agent runs can read agent commentary through the bridge (`GET /api/companies/:id/agent-commentary` and `GET …/agent-commentary/:id`). The server still decides: an agent reads its own entries, and every entry only with `commentary:view`. Before this, no sandboxed agent could read commentary back, even with the grant (MAC-1708). Owner's word on 2026-12-16 (MAC-1708)

## Upstream

[#25536](https://github.com/paperclipai/paperclip/issues/25536), filed 2026-12-16 (MAC-1708)

## Remove when

Upstream bridge allowlist has both GET commentary routes: `sandbox-callback-bridge.test.ts` allows them on the new tag without this commit

## Removal check

```release-track
{
  "subjects": [
    "Let agent runs read agent commentary through the bridge"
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

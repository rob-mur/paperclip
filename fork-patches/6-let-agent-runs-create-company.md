# Let agent runs create a company skill through the bridge

Carried feature. Agent runs can create a company skill through the bridge (MAC-89). The company skill policy still decides; agent edits stay refused

## Upstream

PR [#24413](https://github.com/paperclipai/paperclip/pull/24413), opened 2026-12-10 (owner approved, MAC-490); refs issue [#18941](https://github.com/paperclipai/paperclip/issues/18941), open since 2026-11-04

## Remove when

Upstream bridge allowlist has `POST /api/companies/:id/skills`: `sandbox-callback-bridge.test.ts` allows it on the new tag without this commit

## Removal check

```release-track
{
  "subjects": [
    "Let agent runs create a company skill through the bridge"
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

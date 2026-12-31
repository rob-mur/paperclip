# Let agent runs report a responsibility's status through the bridge

Bug fix. Agent runs can read a responsibility (`GET /api/responsibilities/:id`) and read or write its status (`GET` and `POST …/status-report`) through the bridge. The run prompt asks agents for the status write, but the bridge refused it, so no SSH agent could refresh a status. The server still decides: only the reporting agent, or an agent working under the responsibility, can write (MAC-4073).

## Upstream

[#28364](https://github.com/paperclipai/paperclip/issues/28364), filed 2026-12-31 (MAC-4073)

## Remove when

Upstream's bridge allowlist has the three routes: the responsibility cases in `sandbox-callback-context-routes.test.ts` pass on the new tag without this commit

## Removal check

```release-track
{
  "subjects": [
    "Let agent runs report a responsibility's status through the bridge"
  ],
  "check": {
    "kind": "test",
    "files": [
      "packages/adapter-utils/src/sandbox-callback-context-routes.test.ts"
    ],
    "name": "admits documented context request (GET|POST) /api/responsibilities/"
  }
}
```

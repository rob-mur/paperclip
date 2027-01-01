# Let agent runs add a workspace to a project through the bridge

Carried feature. Agent runs can add a workspace to an existing project through the bridge (`POST /api/projects/:id/workspaces`), so an agent can attach a local folder with `git_worktree` isolation (MAC-89, MAC-186). The handler's project workspace write check still decides; project edits and workspace edits or deletes stay refused. Owner's word on 2026-12-09 (MAC-89, narrow fix; the owner chose to wait a week for upstream first)

## Upstream

PR [#25771](https://github.com/paperclipai/paperclip/pull/25771), opened 2026-12-17 (MAC-186), for issue [#24296](https://github.com/paperclipai/paperclip/issues/24296), filed 2026-12-09

## Remove when

Upstream bridge allowlist has `POST /api/projects/:id/workspaces`: `sandbox-callback-bridge.test.ts` allows it on the new tag without this commit

## Removal check

```release-track
{
  "subjects": [
    "Let agent runs add a workspace to a project through the bridge"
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

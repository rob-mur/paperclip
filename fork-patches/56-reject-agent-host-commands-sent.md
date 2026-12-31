# Reject agent host commands sent in workspace metadata.runtimeConfig

Bug fix. Agent keys cannot save a host-run workspace command in `metadata.runtimeConfig`. `collectProjectWorkspaceCommandPaths` now also checks `metadata.runtimeConfig.workspaceRuntime`, so workspace create, workspace update and project create with a workspace return 403. Before, the check read only top-level `runtimeConfig`, the service saved `metadata` as sent, and startup recovery ran its services on the host. Found by the Superagent review on #25771 (MAC-1735, MAC-2714). Owner's word: yes (owner, 2026-12-24, MAC-2714)

## Upstream

[#27116](https://github.com/paperclipai/paperclip/pull/27116), opened upstream 2026-12-24

## Remove when

`workspace-runtime-routes-authz.test.ts` "rejects agent callers that smuggle project workspace service commands through metadata.runtimeConfig" passes on the new tag without this commit

## Removal check

```release-track
{
  "subjects": [
    "Reject agent host commands sent in workspace metadata.runtimeConfig"
  ],
  "check": {
    "kind": "test",
    "files": [
      "server/src/__tests__/workspace-runtime-routes-authz.test.ts"
    ],
    "name": "rejects agent callers that smuggle project workspace service commands through metadata.runtimeConfig"
  }
}
```

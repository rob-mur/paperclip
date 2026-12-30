# Use the remote Codex login for SSH host authentication

Bug fix. Codex CLI runs on an SSH environment with remote host authentication use the worker's existing login. The VPS credential check previously blocked the provider switch from running Codex on dev-1 (MAC-1699).

## Upstream

[#24183](https://github.com/paperclipai/paperclip/pull/24183), open

## Remove when

The SSH host-auth case in `server/src/__tests__/heartbeat-project-env.test.ts` passes on the new tag without this commit

## Removal check

```release-track
{
  "subjects": [
    "Use the remote Codex login for SSH host authentication"
  ],
  "check": {
    "kind": "test",
    "files": [
      "server/src/__tests__/heartbeat-project-env.test.ts"
    ],
    "name": "defers Codex credential checks to the ssh target when it can supply its own login"
  }
}
```

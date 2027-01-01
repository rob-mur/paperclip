# Give each Codex SSH host-auth run its own CODEX_HOME

Bug fix. Each `codex_local` run on an SSH host with host auth uses its own `CODEX_HOME`: the uploaded asset directory with the run's `config.toml` and skills. Every other entry of the native Codex home (`auth.json`, sessions, state) and every native skill is linked in, and new entries move back to the native home at cleanup. Before, all runs installed into the shared `~/.codex`; overlapping runs failed with "Codex configuration changed; retry this task" or replaced each other's config and skills, and the adapter dropped the shell error (MAC-1944, MAC-2506). Errors from the remote install now carry the shell's stderr. Owner's word: yes (owner, 2026-12-22, MAC-1944)

## Upstream

[#26827](https://github.com/paperclipai/paperclip/issues/26827), filed upstream 2026-12-22

## Remove when

`execute.ssh-host-auth.test.ts` "gives overlapping runs on one host their own configuration and skills" passes on the new tag without this commit

## Removal check

```release-track
{
  "subjects": [
    "Give each Codex SSH host-auth run its own CODEX_HOME"
  ],
  "check": {
    "kind": "test",
    "files": [
      "packages/adapters/codex-local/src/server/execute.ssh-host-auth.test.ts"
    ],
    "name": "gives overlapping runs on one host their own configuration and skills"
  }
}
```

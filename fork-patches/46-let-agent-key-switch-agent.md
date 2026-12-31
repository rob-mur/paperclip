# Let an agent key switch an agent between claude_local and codex_local

Bug fix. An agent key can switch an agent between `claude_local` and `codex_local` when the agent has saved `env` or `cwd`. Both adapters run on the same host, so the guard no longer refuses the values the server carries across. Claude launch args (`extraArgs`) stay out of Codex. On each switch, `extraArgs` and `env` come back exactly from the agent's last configuration revision on the target adapter, so an `env` override added on Codex does not reach Claude; a redacted copy that differs from the current value refuses the switch, unless the request sets that key itself (MAC-2552). Skill override states (`on`, `off`, `user-invocable-only`) under `skillOverrides` in a `--settings` launch arg are no longer redacted when the skill name contains a secret word such as "token", so the saved copy stays exact (MAC-2552). An `aiConnection` that does not fit the target adapter is dropped from `runtimeConfig` unless the request sets one. An agent key still cannot set new `extraArgs` or `env`, and a switch from `paperclip_runner` onto a local adapter keeps the full check (MAC-1754, MAC-1753). Owner's word on 2026-12-17 (MAC-1754)

## Upstream

[#25857](https://github.com/paperclipai/paperclip/issues/25857), filed 2026-12-17 (MAC-1754)

## Remove when

`agent-permissions-routes.test.ts` "claude_local and codex_local switches by an agent key (MAC-1754)" passes on the new tag without this commit

## Removal check

```release-track
{
  "subjects": [
    "Let an agent key switch an agent between claude_local and codex_local"
  ],
  "check": {
    "kind": "test",
    "files": [
      "server/src/__tests__/agent-permissions-routes.test.ts",
      "server/src/__tests__/redaction.test.ts"
    ],
    "name": "claude_local and codex_local switches by an agent key (MAC-1754)"
  }
}
```

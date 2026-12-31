# Never retry a Claude refusal

Bug fix. A Claude safeguard refusal ("safeguards flagged this session", `stop_reason: "refusal"`) is recorded as `claude_refusal` with family `model_refusal`, and recovery never retries it. Before, the transient detector scanned the whole stdout, matched `rateLimitType` in the CLI's `rate_limit_event` telemetry line that every run writes, and won over the refusal check. So each refused run was filed as `claude_transient_upstream` and run again, refusing the same way each time (MAC-3601, MAC-3602). The transient detector now treats a refusal as deterministic, like max-turns, and `claude_refusal` joins the non-retryable continuation codes. Added alone under 55 live patches (MAC-3491)

## Upstream

[#23040](https://github.com/paperclipai/paperclip/issues/23040)

## Remove when

Upstream records a refusal as `claude_refusal` and does not retry it: the "a Claude refusal" tests in `execute.auth-classification.test.ts` and `disposition-repair.test.ts` pass on the new tag without this commit

## Removal check

```release-track
{
  "subjects": [
    "fix(claude-local): never retry a Claude refusal"
  ],
  "check": {
    "kind": "test",
    "files": [
      "packages/adapters/claude-local/src/server/execute.auth-classification.test.ts",
      "server/src/__tests__/disposition-repair.test.ts"
    ],
    "name": "a Claude refusal"
  }
}
```

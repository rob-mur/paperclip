# Record provider unknown for runs on non-Claude models

Bug fix. A `claude_local` run whose session used no Claude model is recorded with provider and biller `unknown`, not Anthropic. Claude Code can point at an Anthropic-compatible gateway that serves other models; the adapter recorded the right model (from `modelUsage`) but hard-coded the provider, so a `gpt-6.2-sol` run showed as Anthropic in the cost views (MAC-3621, MAC-3666). The adapter entry now relabels every usage checkpoint and the result, on both the CLI and ACP lanes, when no reported model is a Claude id or family alias. Claude runs, and runs that also used a Claude model, keep their label. A run labelled `unknown` no longer counts against the Anthropic subscription, because subscription attribution needs the provider to match. A run on an OpenRouter free model (any `<vendor>/<model>:free` ID, e.g. `z-ai/glm-5.3:free`) is recorded as OpenRouter, `metered_api`, at a reported cost of $0 with its real tokens: Claude Code does not know the model and reports a guessed price, which is dropped. An ID without the suffix or the vendor stays `unknown` (MAC-3904). Added alone under 55 live patches (MAC-3491)

## Upstream

[#17805](https://github.com/paperclipai/paperclip/issues/17805) (existing issue, same bug through a z.ai gateway); fix in PR [#27783](https://github.com/paperclipai/paperclip/pull/27783), opened 2026-12-29

## Remove when

Upstream does not record Anthropic for a non-Claude session: `execute.served-provider.test.ts` passes on the new tag without this commit

## Removal check

```release-track
{
  "subjects": [
    "fix(claude-local): record provider unknown for runs on non-Claude models"
  ],
  "check": {
    "kind": "test",
    "files": [
      "packages/adapters/claude-local/src/server/execute.served-provider.test.ts"
    ],
    "name": "claude_local provider for the model that served the run"
  }
}
```

# Carry the fixed wake-prompt text in the cached system prompt

Carried feature. A fresh `claude_local` session reads the fixed wake-prompt text from its cached system prompt, not from the wake prompt. The adapter appends one "standing notes" block (`renderStandingWakeGuidance` in `packages/adapter-utils/src/standing-wake-guidance.ts`) to the prompt bundle, and on a fresh attempt removes those exact lines from the prompt: the fast-response receipt note, the fixed lines of the wake payload, continuation and evidence sections, the harness checkout note, and the fixed task-context lines. Lines with per-run values and the headers that label per-run data stay. Lines inside fenced text are never removed. A resumed session keeps the full prompt, since it may predate the block. If upstream rewords a line, it stays in the prompt, and `standing-wake-guidance-drift.test.ts` fails. About 650 tokens a run move from cache write to cache read, about 0.29M weighted tokens a day (offline count; MAC-3707 lever 1, MAC-3722). Owner's word on 2026-12-29 (MAC-3707)

## Upstream

PR [#28551](https://github.com/paperclipai/paperclip/pull/28551) (opened 2027-01-01). It carries upstream's own wording of the "Task question guidance" line; ours has the fork's shorter one

## Remove when

Upstream carries the fixed wake text in the Claude system prompt: `claude-local-execute.test.ts` "carries the fixed wake text in the system prompt…" passes on the new tag without this commit

## Removal check

```release-track
{
  "subjects": [
    "feat(claude-local): carry the fixed wake-prompt text in the cached system prompt"
  ],
  "check": {
    "kind": "test",
    "files": [
      "server/src/__tests__/claude-local-execute.test.ts"
    ],
    "name": "carries the fixed wake text in the system prompt"
  }
}
```

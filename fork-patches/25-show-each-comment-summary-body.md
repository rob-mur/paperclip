# Show each comment and summary body once in the wake prompt

Carried feature. The wake prompt shows each comment, document and summary body once. The "Fresh session handoff" block keeps the bodies it carries, except the wake comments that the wake prompt quotes as labelled requests (those get `bodyInWakeRequest`). The wake JSON refers to handoff bodies by ID (`bodyInHandoff`, `completedWorkInHandoff`), an interaction outcome that repeats `humanResponses` gets `resultInHumanResponses` (explained in the prompt whenever it appears, with or without a handoff, MAC-4136), and JSON fields that are `null`, `false` or empty, and `updatedAt` equal to `createdAt`, are left out. Offline replay: about 16% less prompt text, about 20M weighted tokens a week (MAC-805 L3a, MAC-854). Owner picked this lever on MAC-805 (2026-12-11)

## Upstream

PR [#25236](https://github.com/paperclipai/paperclip/pull/25236), opened 2026-12-15 (MAC-1285); refs [#14211](https://github.com/paperclipai/paperclip/issues/14211), [#14330](https://github.com/paperclipai/paperclip/issues/14330)

## Remove when

Upstream shows each body once in the wake prompt: `prompt-once.test.ts` "shows each comment, summary and answer once and keeps every ID" passes on the new tag without this commit

## Removal check

```release-track
{
  "subjects": [
    "Show each comment and summary body once in the wake prompt",
    "fix(ci): render a wake continuation that has no messages array (#45)"
  ],
  "check": {
    "kind": "test",
    "files": [
      "packages/adapter-utils/src/prompt-once.test.ts"
    ],
    "name": "shows each comment, summary and answer once and keeps every ID"
  }
}
```

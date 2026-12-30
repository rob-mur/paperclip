# Move a review task to in progress when a comment or reassignment wakes its agent

Bug fix. A comment or a reassignment that wakes the agent on a task in review moves the task to in progress, so the board no longer shows "In review" while the agent works. Monitor checks, children-done and mention wakes still leave the task in review, and so does a comment wake that reports a lost review path, so upstream's review-path recovery still runs (MAC-506, MAC-687)

## Upstream

[#24417](https://github.com/paperclipai/paperclip/issues/24417), filed 2026-12-10; PR [#25051](https://github.com/paperclipai/paperclip/pull/25051), opened 2026-12-14 (owner: "Open when ready", 2026-12-12, MAC-946)

## Remove when

Upstream claims an `in_review` task for `issue_commented` and `issue_assigned` wakes: `heartbeat-auto-checkout.test.ts` "claims a review issue when a … wake starts new work on it" passes on the new tag without this commit

## Removal check

```release-track
{
  "subjects": [
    "Move a review task to in progress when a comment or reassignment wakes its agent"
  ],
  "check": {
    "kind": "test",
    "files": [
      "server/src/__tests__/heartbeat-auto-checkout.test.ts"
    ],
    "name": "claims a review issue when a"
  }
}
```

# Wait for each GitHub recovery batch, not 1 s per poll

Bug fix, tests only. The GitHub webhook recovery test "reconstructs more than one page of GitHub recovery deadlines" moves fake time only to the coordinator's next wake, one batch at a time, and keeps the full request log. Before, it moved fake time 1 s per `vi.waitFor` poll, so on a slow runner the fixtures' first scan came due, sent `GET /app/hook/config`, and failed fork PR CI at random (MAC-436). Upstream PR #24055 plus the follow-up commit [`a36db5cc`](https://github.com/james8814/paperclip/commit/a36db5cceb0562e5a39defad90c7a9e87456ff61) that james8814 offered on it. Owner's word on 2026-12-14 (MAC-436)

## Upstream

PR [#24055](https://github.com/paperclipai/paperclip/pull/24055), opened 2026-12-07, not merged; no upstream issue

## Remove when

The new upstream stable tag has a merged fix for this test (#24055 or another), so its `github-webhook-recovery.integration.test.ts` no longer moves fake time 1 s per `vi.waitFor` poll. Drop the commit, do not port it

## Removal check

```release-track
{
  "subjects": [
    "test(chat): wait for each GitHub recovery batch, not 1 s per poll"
  ],
  "check": {
    "kind": "manual",
    "note": "upstream merges a fix for the flaky GitHub recovery test (#24055 or another); a test check cannot tell: our test file is the fix, so it passes on any tag"
  }
}
```

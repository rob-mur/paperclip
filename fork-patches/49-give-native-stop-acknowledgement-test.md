# Give the native Stop acknowledgement test a real deadline

Bug fix, tests only. The runner-e2e test "does not accept cancelled status as native Stop acknowledgement" (`tests/runner-e2e/github-review-journey.test.ts`) gives `stopOwnedGitHubReviewRun` a 1 s deadline instead of 1 ms. With 1 ms the deadline could pass during the first run read and the cancel request, so `awaitJourneyCondition` never polled and the test failed at random with only one `GET`, failing fork PR CI. Owner's word on 2026-12-21 (MAC-2150, MAC-2218)

## Upstream

[#26593](https://github.com/paperclipai/paperclip/issues/26593), filed 2026-12-21 (MAC-2150)

## Remove when

The upstream test no longer passes a 1 ms deadline, or `awaitJourneyCondition` checks once before it looks at the deadline. Check by hand: our commit is the fix, so the test passes on any tag most of the time

## Removal check

```release-track
{
  "subjects": [
    "test(runner-e2e): give the native Stop acknowledgement test a real deadline"
  ],
  "check": {
    "kind": "manual",
    "note": "upstream's test no longer passes a 1 ms deadline, or awaitJourneyCondition checks once before the deadline; a test check cannot tell: the test passes most of the time with 1 ms"
  }
}
```

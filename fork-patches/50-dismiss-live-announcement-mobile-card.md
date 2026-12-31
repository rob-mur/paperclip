# Dismiss the live announcement in mobile-card-scroll

Bug fix, tests only. The e2e test `mobile-card-scroll.spec.ts` dismisses a Paperclip announcement through a "Dismiss announcement" locator handler, as `board-attachment-receipts.spec.ts` does, and checks the card is visible before each touch swipe so the handler gets its turn (raw CDP touch events skip locator handlers). Before, the e2e server loaded the live announcement feed, and the "Introducing Slack" announcement could open over the approval card on the mobile viewport. The swipes then landed on it, the card stopped scrolling and the Chat case failed at random in `e2e shard (3/4)`; on 2026-12-21 it failed on 4 fork PRs (MAC-2214). Owner's word on 2026-12-21 (MAC-2214)

## Upstream

[#26594](https://github.com/paperclipai/paperclip/issues/26594), filed 2026-12-21 (MAC-2214)

## Remove when

The new upstream stable tag has a merged fix for #26594: its `mobile-card-scroll.spec.ts` dismisses or waits out the announcement, or its e2e web server no longer loads the live announcement feed. Drop the commit, do not port it

## Removal check

```release-track
{
  "subjects": [
    "test(e2e): dismiss the live announcement in mobile-card-scroll"
  ],
  "check": {
    "kind": "manual",
    "note": "upstream merges a fix for #26594 (the test handles the announcement, or e2e stops loading the live feed); a test check cannot tell: our test file is the fix, so it passes on any tag"
  }
}
```

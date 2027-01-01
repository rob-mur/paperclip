# Copy the full comment thread with Copy as markdown

Carried feature. "Copy as markdown" on a task copies the title and description, then every comment in order with its author and timestamp (UTC). A task with no comments copies the same text as before. Comments load from the API at copy time, so the copy holds the whole thread, not only the part the page has loaded (MAC-1514). Owner's word on 2026-12-15 (MAC-8)

## Upstream

Issue [#24202](https://github.com/paperclipai/paperclip/issues/24202), filed 2026-12-08. No upstream PR yet: the owner decides that on its own (MAC-1514)

## Remove when

Upstream "Copy as markdown" on a task includes the comment thread with authors and timestamps

## Removal check

```release-track
{
  "subjects": [
    "Copy the full comment thread with Copy as markdown"
  ],
  "check": {
    "kind": "manual",
    "note": "upstream Copy as markdown includes comments (#24202); a test check cannot tell: our test imports our own helper, which a clean tag does not have"
  }
}
```

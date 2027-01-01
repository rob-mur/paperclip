# Stop fresh continuations after 8 without progress

Backport. The caps on automatic continuation counted a rolling hour. The backoff settles at 15 minutes, so a task whose runs always fail never reached them and restarted without limit (MAC-4166, seen 56 times on MAC-4040). Upstream stops after 8 continuations without a successful run, blocks the task and leaves it to a person. A successful run, a person's comment or a Retry starts the count again

## Upstream

[#26060](https://github.com/paperclipai/paperclip/pull/26060), merged on `master` (`2b807861f8`)

## Remove when

The first upstream stable tag that contains `2b807861f8`

## Removal check

```release-track
{
  "subjects": [
    "fix(recovery): bound consecutive non-progressing fresh continuations (#26060)"
  ],
  "check": {
    "kind": "ancestor",
    "commit": "2b807861f8"
  }
}
```

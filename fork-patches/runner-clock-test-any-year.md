# Let the Runner clock test pass in any year

Backport, test only. The Runner test "uses fixture time only" compared the computer's year with a fixture date in August 2026. It fails on every run since 1 January 2027 UTC, so no fork PR could go green (found on MAC-4081). The commit is upstream's fix without changes: the test now checks each timestamp against the fixture clock.

## Upstream

[#28449](https://github.com/paperclipai/paperclip/pull/28449), merged on `master` 2027-01-01 (`8abca7edce`)

## Remove when

The first upstream stable tag that contains `8abca7edce`

## Removal check

```release-track
{
  "subjects": [
    "test(runner): check scenario timestamps against the fixture clock"
  ],
  "check": {
    "kind": "ancestor",
    "commit": "8abca7edce"
  }
}
```

# Stop fresh continuations after 3 identical failures

Backport. Needs `bound-fresh-continuations`. A task whose last 3 runs failed with the same code and the same error text stops at once, not after 8 (MAC-4166). The commit also carries one small SQL helper from [#26021](https://github.com/paperclipai/paperclip/pull/26021) (`f718188142`), which this fix calls. The rest of #26021 is not here

## Upstream

[#27031](https://github.com/paperclipai/paperclip/pull/27031), merged on `master` (`141f138cc4`)

## Remove when

The first upstream stable tag that contains `141f138cc4`

## Removal check

```release-track
{
  "subjects": [
    "fix(recovery): stop fresh continuations after repeated identical failures (#27031)"
  ],
  "check": {
    "kind": "ancestor",
    "commit": "141f138cc4"
  }
}
```

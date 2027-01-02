# Stop ordinary automatic wakes after 3 identical failures

Bug fix. Needs `stop-identical-continuations`. The upstream limits cover only continuations from saved work. Failure codes that are not continued that way, such as `workspace_provider_failed`, still restarted every 15 minutes without limit (MAC-4166). The sweep now applies the limit of 3 identical failures to every wake it sends. Provider usage limits do not count, because they end at the provider's reset. Runs refused by another run's workspace hold count only once the sweep itself has restarted the task 3 times, so a released hold still lets the task continue

## Upstream

[#28556](https://github.com/paperclipai/paperclip/issues/28556), filed 2027-01-01

## Remove when

`assigned-work-invariant.test.ts` "stops ordinary wakes too" passes on the new tag without this commit

## Removal check

```release-track
{
  "subjects": [
    "fix(recovery): stop ordinary automatic wakes after repeated identical failures"
  ],
  "check": {
    "kind": "test",
    "files": [
      "server/src/__tests__/assigned-work-invariant.test.ts"
    ],
    "name": "stops ordinary wakes too"
  }
}
```

# Record a suppressed disposition repair as never started

Bug fix. When the dispatch gate cancels a queued disposition repair before the agent starts, the run is recorded as never started, so recovery no longer holds the task and moves it to blocked after a clean finish (MAC-686, real case MAC-26). Port of upstream's open fix PR. Owner's word on 2026-12-10 (MAC-686)

## Upstream

[#16816](https://github.com/paperclipai/paperclip/issues/16816), open since 2026-10-19; fix in [#24384](https://github.com/paperclipai/paperclip/pull/24384), not merged

## Remove when

The new upstream stable tag contains #24384 or an equal fix: `heartbeat-disposition-repair-suppression.test.ts` passes on the new tag without this commit

## Removal check

```release-track
{
  "subjects": [
    "fix(recovery): record a suppressed disposition repair as never started"
  ],
  "check": {
    "kind": "test",
    "files": [
      "server/src/__tests__/heartbeat-disposition-repair-suppression.test.ts"
    ],
    "name": "cancels the repair with a never-started receipt, without calling the adapter or holding the task"
  }
}
```

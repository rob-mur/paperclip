# Hold background and comment wakes for a few minutes before a run starts

Carried feature. A comment or background wake (monitor, retry, repair, recovery) for a task with no queued or running run waits a few minutes (5 by default) before its run starts. Later comment or background wakes for the same agent and task in that time join the held run. Assignments, approvals and runs a person starts by hand never wait. Instance → General has a switch for each kind and the minutes. Saved as `wakeHoldUntil` and `wakeHoldKind` on the queued run, so no migration (MAC-855). The waiting task shows which hold it is in and when the hold ends (MAC-1074). A run a person cancels while held ends cancelled, with no automatic retry (MAC-1074). Owner's word on 2026-12-11 (MAC-805). `PAPERCLIP_WAKE_HOLD=off` also starts runs that were already held, from the review of #25238, commit `0e694b5e7e` (MAC-4039). That commit's other fix, no null hold fields on deferred wakes, is folded into patch 62, because patch 62 edits the same lines

## Upstream

PR [#25238](https://github.com/paperclipai/paperclip/pull/25238), opened 2026-12-15 (owner approved with the feature, MAC-805 / MAC-490)

## Remove when

The new upstream stable tag holds comment and background wakes the same way: `heartbeat-wake-hold.test.ts` passes on the new tag without this commit

## Removal check

```release-track
{
  "subjects": [
    "Hold background and comment wakes for a few minutes before a run starts",
    "fix(ci): start e2e wakes at once and pin the new instance setting files (#48)"
  ],
  "check": {
    "kind": "test",
    "files": [
      "server/src/__tests__/heartbeat-wake-hold.test.ts"
    ]
  }
}
```

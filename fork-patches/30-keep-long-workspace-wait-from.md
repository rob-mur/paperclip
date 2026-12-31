# Keep a long workspace wait from stranding its queued run

Bug fix. A run that waits for a free workspace or environment run slot is retried every one to two minutes with no limit, and each retry counted as one hop in the chat control recovery proof. After about two hours the proof hit its 64-hop limit, came back unresolved, and the queued run was never claimed; continuation wakes on the same task stalled too. A `workspace_busy` retry hop no longer counts toward the limit (a separate cap of 4096 bounds the walk), other automatic retries still fail closed, and the claim logs why it keeps a run queued. 31 queued runs were stranded on 2026-12-13 (MAC-1138). Owner's word on 2026-12-13 (MAC-1132). Second route (MAC-1156): the assigned-work sweep can continue one task up to 6 times an hour with no end, and after 64 automatic continuations in a row the walk ran out and the next one stayed queued (2.5 days in the upstream report). The walk now steps over a whole run of plain continuations (same agent, automatic `issue_continuation_needed` or `issue_status_changed`, no retry or native parent, no chat action, no coalesced user cause) in one hop, to the newest run on the issue with any other cause. A walk that still runs out of hops fails the run at the claim with the unresolved code instead of keeping it queued, so upstream's test "defers exhausted automatic ancestry…" in `heartbeat-process-recovery.helper.ts` now expects the failure. Owner's word on 2026-12-20 (MAC-1156)

## Upstream

[#25015](https://github.com/paperclipai/paperclip/issues/25015), filed 2026-12-13 (MAC-1138); second route reported there on 2026-12-17

## Remove when

Upstream clears a long workspace wait and a long continuation chain: `run-authority-read-projections.test.ts` "clears a run that waited for a free slot through more retries than the ancestry limit" and "clears a continuation after more automatic continuations in a row than the ancestry limit" pass on the new tag without this commit

## Removal check

```release-track
{
  "subjects": [
    "Keep a long workspace wait from stranding its queued run"
  ],
  "check": {
    "kind": "test",
    "files": [
      "server/src/__tests__/run-authority-read-projections.test.ts"
    ],
    "name": "clears a run that waited for a free slot through more retries than the ancestry limit|clears a continuation after more automatic continuations in a row than the ancestry limit"
  }
}
```

# Count a person's stop after a hand-off; stop the refusal backoff reset

Bug fix. The assigned-work sweep counts a run that a person stopped as their stop even after the task moves to another agent. Before, a board-stopped task under a no-replay hold was retried every 15 minutes forever, with no notice, once it was reassigned (MAC-637, real case MAC-6). Its refusal backoff half is row 32 since MAC-1036. Owner's word on 2026-12-10 (MAC-637)

## Upstream

[#24504](https://github.com/paperclipai/paperclip/issues/24504), filed 2026-12-11 (MAC-637); fix in [#24638](https://github.com/paperclipai/paperclip/pull/24638), not merged (MAC-950)

## Remove when

Upstream's sweep treats a board-stopped run as a person's stop after reassignment: `assigned-work-invariant.test.ts` "a run a person stopped still counts as their stop after the task moves to another agent" passes on the new tag without this commit. The commit's own `Remove when:` trailer still names the backoff test too; the ledger is the one to follow

## Removal check

```release-track
{
  "subjects": [
    "Count a person's stop after a hand-off; stop the refusal backoff reset"
  ],
  "check": {
    "kind": "test",
    "files": [
      "server/src/__tests__/assigned-work-invariant.test.ts"
    ],
    "name": "a run a person stopped still counts as their stop after the task moves to another agent"
  }
}
```

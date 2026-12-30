# Count a cancelled workspace retry of any adapter as never started

Bug fix. When the control plane cancels a `workspace_busy` retry before it starts, the retry counts as never run for any adapter, not only `paperclip_runner`. Before this, the retry of a `claude_local` run that waited for a free environment run slot got an "outcome unknown" hold, and each later wake and Retry was refused with `execution_reconciliation_required`. Patch 15 makes these waits more common (MAC-872, real case MAC-861). Owner's word on 2026-12-11 (MAC-872)

## Upstream

[#24530](https://github.com/paperclipai/paperclip/issues/24530), filed 2026-12-11 (MAC-872)

## Remove when

Upstream admits a cancelled `workspace_busy` retry whose parent is a `claude_local` workspace wait: `explicit-native-continuation.test.ts` "admits a fresh direction after a cancelled workspace retry of a claude_local run" passes on the new tag without this commit

## Removal check

```release-track
{
  "subjects": [
    "Count a cancelled workspace retry of any adapter as never started"
  ],
  "check": {
    "kind": "test",
    "files": [
      "server/src/services/explicit-native-continuation.test.ts"
    ],
    "name": "admits a fresh direction after a cancelled workspace retry of a claude_local run"
  }
}
```

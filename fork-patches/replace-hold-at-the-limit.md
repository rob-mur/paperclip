# Replace the older hold when a task reaches the continuation limit

Bug fix. Needs `bound-fresh-continuations`. A task has one active recovery action. When it already had one, such as a stranded-task hold, adding the limit hold broke the unique index `issue_recovery_actions_active_source_uq`, and each later sweep failed the same way (MAC-4166). The sweep now closes the older hold first

## Upstream

[#28555](https://github.com/paperclipai/paperclip/issues/28555), filed 2027-01-01

## Remove when

`assigned-work-invariant.test.ts` "replaces the hold a failed task already has when the limit is reached" passes on the new tag without this commit

## Removal check

```release-track
{
  "subjects": [
    "fix(recovery): replace the older hold when a task reaches the continuation limit"
  ],
  "check": {
    "kind": "test",
    "files": [
      "server/src/__tests__/assigned-work-invariant.test.ts"
    ],
    "name": "replaces the hold a failed task already has when the limit is reached"
  }
}
```

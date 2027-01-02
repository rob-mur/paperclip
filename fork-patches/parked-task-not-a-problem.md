# Keep a task that waits only on a parked task out of the inbox problems

Carried feature. A blocked task no longer raises an inbox problem when the task at the end of its chain is parked in the backlog, assigned or not. Use case: our project leads release backlog tasks against a weekly budget, and the blocked-task triage watches the blocked ones, so a parked task is waiting and not stuck. A parked task that itself waits on something stuck still raises the problem. Owner's word: yes (owner, 2027-01-02, MAC-4217; patch MAC-4218)

## Upstream

None yet. To be offered upstream only when the owner says so (MAC-4218). #24310 covers only the scheduled check

## Remove when

Upstream stops raising an inbox problem for a parked blocker: `issue-blocker-attention.test.ts` "covers a parent that waits only on a parked backlog task" passes on the new tag without this commit, or the owner drops the feature

## Removal check

```release-track
{
  "subjects": [
    "Keep a task that waits only on a parked task out of the inbox problems"
  ],
  "check": {
    "kind": "test",
    "files": [
      "server/src/__tests__/issue-blocker-attention.test.ts"
    ],
    "name": "covers a parent that waits only on a parked backlog task"
  }
}
```

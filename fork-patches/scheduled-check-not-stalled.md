# Count a blocker's scheduled check as a waiting path in the inbox

Bug fix. A blocked task raised an inbox problem ("review stalled") when the task at the end of its chain was in review with a check scheduled in the future, although the task's own review view showed it as covered. The blocker flag now uses the same rule as that view (`hasScheduledIssueMonitorPath`). An overdue, timed-out or used-up check still raises the problem, and so does a check whose agent cannot run (paused, for example by its budget). A scheduled check covers only its own chain: it does not hide another stuck blocker of the same task. Owner's word: yes (owner, 2027-01-02, MAC-4217; patch MAC-4218). It replaces the owner's choice of 2026-12-10 to wait for upstream (MAC-639)

## Upstream

[#24310](https://github.com/paperclipai/paperclip/issues/24310), filed 2026-12-09, open, "fix in progress" (followed on MAC-232)

## Remove when

The new upstream stable tag fixes #24310: `issue-blocker-attention.test.ts` "covers the chain while the check is in the future" passes on the new tag without this commit

## Removal check

```release-track
{
  "subjects": [
    "Count a blocker's scheduled check as a waiting path in the inbox"
  ],
  "check": {
    "kind": "test",
    "files": [
      "server/src/__tests__/issue-blocker-attention.test.ts"
    ],
    "name": "covers the chain while the check is in the future"
  }
}
```

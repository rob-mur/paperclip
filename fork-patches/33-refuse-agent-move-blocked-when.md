# Refuse an agent's move to blocked when nothing will end the wait

Bug fix. An agent cannot move a task to blocked unless the task has an unresolved blocking task, a pending card or approval, or a user assignee. An unblock note that the agent owns itself is not enough, because it reaches nobody's inbox. The error tells the agent to post a question or confirmation card and move the task to in review, or to use a monitor and in review for a wait on an outside system (a blocked task cannot keep a monitor). Board users are not changed. The Paperclip skill and the runner API example no longer show a self-owned blocker. Second route next to row 16 (MAC-961, real case MAC-177). Owner's word on 2026-12-12 (MAC-958)

## Upstream

Upstream issue [#24637](https://github.com/paperclipai/paperclip/issues/24637), filed 2026-12-12 (MAC-961)

## Remove when

Upstream refuses an agent's move to blocked whose only wait path is a self-owned unblock note: `issue-execution-policy-routes.test.ts` "rejects a move whose only wait path is a self-owned unblock note" passes on the new tag without this commit

## Removal check

```release-track
{
  "subjects": [
    "Refuse an agent's move to blocked when nothing will end the wait"
  ],
  "check": {
    "kind": "test",
    "files": [
      "server/src/__tests__/issue-execution-policy-routes.test.ts"
    ],
    "name": "rejects a move whose only wait path is a self-owned unblock note"
  }
}
```

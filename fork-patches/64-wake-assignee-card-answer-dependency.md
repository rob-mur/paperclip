# Wake the assignee for a card answer on a dependency-blocked task

Bug fix. A person's answer to a `request_confirmation` card on a dependency-blocked task wakes the assignee for a bounded turn, like a human comment does. Before, the dependency gate checked the answer with `isVerifiedDependencyInteractionResponse`, which needed `mutation: "interaction"` in the run context; upstream puts that marker there only for `ask_user_questions` (#19787). So with a run active the promoted answer run was cancelled with `issue_dependencies_blocked`, and with no run active the wake was skipped (MAC-3779, real case MAC-3731). The verifier now reads the card id without that marker; the stored row (same issue, card by this agent, resolved by a user, same status) stays the proof. The run context does not change. Added alone under 55 live patches (MAC-3491)

## Upstream

[#28062](https://github.com/paperclipai/paperclip/issues/28062), filed 2026-12-30

## Remove when

Upstream lets a confirmation answer through the dependency gate: the `heartbeat-dependency-scheduling.test.ts` case "wakes the assignee for a card answered on a dependency-blocked task" passes on the new tag without this commit

## Removal check

```release-track
{
  "subjects": [
    "fix(heartbeat): wake the assignee for a card answer on a dependency-blocked task"
  ],
  "check": {
    "kind": "test",
    "files": [
      "server/src/__tests__/heartbeat-dependency-scheduling.test.ts"
    ],
    "name": "wakes the assignee for a card answered on a dependency-blocked task"
  }
}
```

# List open questions on tasks the person is responsible for

Bug fix. Inbox lists open questions on tasks you are responsible for, and task navigation counts them as unread (MAC-92, MAC-244)

## Upstream

[#24370](https://github.com/paperclipai/paperclip/issues/24370), filed 2026-12-09 (MAC-357); fix in [#24672](https://github.com/paperclipai/paperclip/pull/24672), not merged (MAC-940)

## Remove when

Upstream Mine inbox lists an open-recipient pending request to the task's responsible person: `inbox-mine-candidates.test.ts` "lists an agent-created task with an open question…" passes on the new tag without this commit

## Removal check

```release-track
{
  "subjects": [
    "fix(inbox): list open questions on tasks the person is responsible for"
  ],
  "check": {
    "kind": "test",
    "files": [
      "server/src/__tests__/inbox-mine-candidates.test.ts"
    ],
    "name": "lists an agent-created task with an open question for the person responsible for it"
  }
}
```

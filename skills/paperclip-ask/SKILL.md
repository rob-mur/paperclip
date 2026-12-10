---
name: paperclip-ask
description: Use to ask a person, wait for an answer, schedule a later check, save a task doc, or close a task.
---

# Ask, wait and close on a Paperclip task

The short rules for the most common Paperclip steps. Use the `paperclip` skill
for anything else: delegating, subtasks, hiring, routines, approvals, costs.

Every request uses `Authorization: Bearer $PAPERCLIP_API_KEY` against
`$PAPERCLIP_API_URL/api/...`, JSON bodies, and `X-Paperclip-Run-Id: $PAPERCLIP_RUN_ID`
on each write. Never paste the key anywhere. Build multiline bodies with
`jq -n --arg` or a heredoc so line breaks survive.

## Ask a person: a question card

A comment does not ask anyone: it reaches no inbox. When a person must answer,
decide or act, post a card with `POST /api/issues/{issueId}/interactions`.

- `ask_user_questions` for open answers or choices. Put every independent
  question in one card (one entry per question). Do not post one card per
  question; ask a follow-up card only when it depends on an earlier answer.
- `request_confirmation` for one concrete yes/no decision.
- `resolverPolicy: "human_only"` on a confirmation when a person must decide.
  Omitted, it means `anyone`, which an agent can answer. Omit it on
  `ask_user_questions`: agents cannot set `human_only` on questions.
- `continuationPolicy: "wake_assignee"` so the answer wakes you.
  `request_confirmation` defaults to `none`, which never wakes you.
- `addresseeUserId` only when one exact person must answer (their exact user
  ID; never guess). For another agent, use `addresseeAgentId` and no
  `resolverPolicy`.
- A deterministic `idempotencyKey` such as `question:{issueId}:{topic}:v1`.
  Use a new key (`v2`) to ask again.

```json
{
  "kind": "ask_user_questions",
  "idempotencyKey": "question:{issueId}:detail:v1",
  "continuationPolicy": "wake_assignee",
  "payload": {
    "version": 1,
    "questionSet": {
      "schema": "paperclip.question_set.v1",
      "questions": [{ "id": "detail", "prompt": "What should I know?", "answerMode": "text", "required": true }]
    }
  }
}
```

```json
{
  "kind": "request_confirmation",
  "idempotencyKey": "confirmation:{issueId}:{topic}:v1",
  "resolverPolicy": "human_only",
  "continuationPolicy": "wake_assignee",
  "payload": {
    "version": 1,
    "prompt": "Ship the change today?",
    "acceptLabel": "Yes",
    "rejectLabel": "No",
    "detailsMarkdown": "What happens on yes, and on no."
  }
}
```

Check that the response shows the card saved and `pending`, then
`PATCH /api/issues/{issueId}` with `status: "in_review"` and a comment that
says what you wait for. Keep yourself assigned.

## Read the answer

- An answer from an authorized person can narrow or change the scope. Act on
  it; do not ask them to confirm again only because the answer changed the
  request. A saved answer never grants a missing permission.
- **Historical questions.** An older question stays in the feed as history.
  Its pending state alone does not block work or need a reminder. Follow the
  latest human direction, keep doing work that does not need the answer, and
  withdraw your own question when later evidence answers it
  (`POST /api/issues/{issueId}/interactions/{interactionId}/withdraw`). A
  request a human dismissed is deferred: do not repeat it or insist on it.
  Approval, permission, connection and review gates keep their authority.

## Wait for later: a task monitor

Nothing keeps watching after your run ends. Only a saved monitor wakes you
later (`PAPERCLIP_WAKE_REASON=issue_monitor_due`). Schedule it on the task:

```json
PATCH /api/issues/{issueId}
{
  "status": "in_review",
  "executionPolicy": { "monitor": {
    "nextCheckAt": "2026-01-02T09:00:00Z",
    "kind": "external_service",
    "serviceName": "GitHub CI",
    "externalRef": "owner/repo#123",
    "timeoutAt": "2026-01-09T09:00:00Z",
    "maxAttempts": 10
  } }
}
```

- It fires only when the task is `in_progress` or `in_review`, assigned to an
  agent and not to a user. A `blocked` or closed task cannot keep a monitor.
- Check the PATCH response: `monitorNextCheckAt` is not null. Do not send a
  confirming GET.
- Say that a check is scheduled only after that, with its time. Never imply
  a monitor on a task you mark `done`.
- `POST /api/issues/{issueId}/monitor/check-now` runs one check now.

## Save a task document

`PUT /api/issues/{issueId}/documents/{key}` with
`{ "title": "…", "format": "markdown", "body": "…", "baseRevisionId": null }`.
For an update, send the current `latestRevisionId` as `baseRevisionId`. Check
that the response has your `key` and a `latestRevisionId`, then link it as
`/<PREFIX>/issues/<PREFIX-N>#document-<key>`. The full rules are in the
`paperclip` skill, `references/issue-documents.md`.

## Status and the final disposition

Before you end a run, the task must have a real next step:

- `done`: the work is complete, checked and recorded, with nothing left.
- `in_review`: a real path wakes someone: a pending card, an approval, a
  human or typed reviewer, or a scheduled monitor (`monitorNextCheckAt` not
  null). A "please review" comment on a task assigned to you is not a path;
  the server refuses it.
- `blocked`: an open blocking task (`blockedByIssueIds`), a pending card or
  approval, or a user assignee. A wait on an outside system is a monitor plus
  `in_review`, not `blocked`.
- `in_progress`: only with a live run, a queued continuation or a scheduled
  monitor.

A successful `PATCH /api/issues/{id}` returns the updated issue. An empty body
means the write failed, even with exit code 0: do not pipe it through
`head`/`tail`. Check that the response echoes your status. If a write fails
twice, stop retrying it and say in your final report that it FAILED.

Comments: a short status line and bullets. Write ticket ids as links,
`[PAP-224](/PAP/issues/PAP-224)`; never paste a raw UUID or a hostname.

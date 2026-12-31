# Refuse an agent's move to done when its closing comment asks the user

Bug fix. An agent cannot close a task as done when its closing comment (or, when the update has none, the latest comment the same run posted on that task) asks the user to decide or act ("Your decision", "Tell me which…", "Should I…?"). The update is refused and the agent is told to post a question card and move the task to in review, so the ask reaches the inbox (MAC-500, real case MAC-483). An earlier ask the run settled itself no longer blocks, a native agent's final review approval is checked too, `~~~` fences and soft line breaks are handled, and the matcher's windows and input are bounded (Greptile and Superagent on the upstream PR, MAC-1958). Owner's word on 2026-12-10 (MAC-500)

## Upstream

[#24426](https://github.com/paperclipai/paperclip/issues/24426), filed 2026-12-10; PR [#25035](https://github.com/paperclipai/paperclip/pull/25035), opened 2026-12-13 (owner: "Open when ready", 2026-12-12, MAC-947); review answered 2026-12-20 (MAC-1958)

## Remove when

Upstream refuses or reroutes an agent's move to done whose closing comment asks the user for something: `issue-execution-policy-routes.test.ts` "agent closes an issue as done with an ask for the user" passes on the new tag without this commit

## Removal check

```release-track
{
  "subjects": [
    "Refuse an agent's move to done when its closing comment asks the user"
  ],
  "check": {
    "kind": "test",
    "files": [
      "server/src/__tests__/issue-execution-policy-routes.test.ts"
    ],
    "name": "agent closes an issue as done with an ask for the user"
  }
}
```

# Let a task drain exempt named agents

Carried feature. A task drain can exempt named agents: `POST /api/instance/task-drain` takes `exemptAgentIds`; their wakes, runs, timers and monitors go on while every other agent is held, and `GET` reports the list and leaves their runs out of `activeRuns`. A member who is not an instance admin sees only the exempt agents of their own companies, and each company's audit row names only its own. A monitor follows the agent it wakes: a provider-quota monitor on a task in review goes on when the reviewer is exempt, not the assignee (MAC-4136). Before, a drain also held the replies to the agent the owner was working with (MAC-283, real case MAC-278). Owner's word on 2026-12-09 (MAC-283)

## Upstream

Issue [#24345](https://github.com/paperclipai/paperclip/issues/24345), filed 2026-12-09 (MAC-283); PR [#26589](https://github.com/paperclipai/paperclip/pull/26589), opened 2026-12-21 (MAC-2186), draft until its CI is green; its review fixes (c8b46787e, 32e63233f4) carried here on 2026-12-21 (MAC-2217); its security review fix (f9900f4ed) carried here on 2026-12-28 (MAC-3392)

## Remove when

Upstream `POST /api/instance/task-drain` accepts agents to exempt and dispatches their wakes during the drain: `heartbeat-task-drain-exemption.test.ts` and `task-drain-exemption-admission.test.ts` pass on the new tag without this commit

## Removal check

```release-track
{
  "subjects": [
    "Let a task drain exempt named agents"
  ],
  "check": {
    "kind": "test",
    "files": [
      "server/src/__tests__/heartbeat-task-drain-exemption.test.ts",
      "server/src/__tests__/task-drain-exemption-admission.test.ts"
    ]
  }
}
```

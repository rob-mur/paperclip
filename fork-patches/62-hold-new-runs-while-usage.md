# Hold new runs while usage is high

Carried feature. A usage guard holds new runs while combined usage is high. Before a queued run starts, the scheduler reads one usage figure (five-hour and weekly percentages) from an instance-configured endpoint. A run waits while either window is at or above its lane's line: background runs (tasks created by a routine and their sub-tasks, and timer runs with no task) from 80%, other agent runs from 90%. Runs from the owner (a comment, chat message, answered card, Run or Retry) never wait, and running runs are never stopped. A held run stays queued with a usage wake hold, shows "Waiting on usage" with its expected start, and is checked again every 5 minutes, starting once usage drops under the line, at the latest at the window's reset. If the endpoint cannot be read, or its data is over 10 minutes old, runs start and a warning is logged. A run that still hits a provider limit uses the existing provider-limit wait. Off by default; settings `usageGuard.enabled`, `usageGuard.endpointUrl`, `usageGuard.backgroundPct` and `usageGuard.agentPct` on the instance General settings (MAC-3765). Owner's word on 2026-12-30 (MAC-3731, second one-off exception to the maintenance-only rule)

## Upstream

None yet

## Remove when

Upstream ships an equal launch guard: `server/src/__tests__/heartbeat-usage-guard.test.ts` passes on the tag without our commit

## Removal check

```release-track
{
  "subjects": [
    "feat(heartbeat): hold new runs while usage is high"
  ],
  "check": {
    "kind": "test",
    "files": [
      "server/src/__tests__/heartbeat-usage-guard.test.ts"
    ]
  }
}
```

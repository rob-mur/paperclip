# Let authorized agents cancel heartbeat runs through the bridge

Carried feature. Agents that manage a run's agent can cancel that run; in practice only Chief of Staff (MAC-111). Owner waived the week on 2026-12-08. An agent's Stop of a native run ends it cancelled, like a person's Stop, and an agent that may not read run telemetry gets only the run's id and status back. Both come from the review of #25073, commit `e9b07231d6` (MAC-4039)

## Upstream

Issue [#24371](https://github.com/paperclipai/paperclip/issues/24371), filed 2026-12-09, asks upstream whether to allow it. PR [#25073](https://github.com/paperclipai/paperclip/pull/25073), opened 2026-12-14 (MAC-951), not merged. Also listed under "Related problems" in [#24230](https://github.com/paperclipai/paperclip/issues/24230); upstream blocks this route on purpose

## Remove when

Upstream lets an agent with `tasks:manage_active_checkouts` cancel a run through the bridge (`POST /api/heartbeat-runs/:id/cancel`)

## Removal check

```release-track
{
  "subjects": [
    "Let authorized agents cancel heartbeat runs through the bridge"
  ],
  "check": {
    "kind": "manual",
    "note": "upstream lets an agent with tasks:manage_active_checkouts cancel a run through the bridge"
  }
}
```

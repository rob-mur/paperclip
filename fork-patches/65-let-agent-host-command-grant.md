# Let an agent with the host-command grant manage every routine

Bug fix. An agent with a working `agents:configure_host_commands` grant (row 45; in practice only the Chief of Staff) can manage every routine in the company, in any run: `PATCH /api/routines/:id`, its triggers and manual runs. Before, an agent could edit another agent's routine only in a run its responsible person directed, so edits in runs a routine, a monitor, another agent or a question-card answer woke got a 403 (MAC-3732, MAC-3739). The grant already lets that agent reconfigure every agent, so this adds no new authority. Responsibility changes stay people-only. Owner asked for it on MAC-3732.

## Upstream

[#4264](https://github.com/paperclipai/paperclip/issues/4264) (existing issue; our case added 2026-12-29, [comment](https://github.com/paperclipai/paperclip/issues/4264#issuecomment-8199787073))

## Remove when

Upstream lets an agent with company-wide authority manage another agent's routine in a run no person directed. If row 45 is dropped first, rework this patch onto the grant that replaces it

## Removal check

```release-track
{
  "subjects": [
    "fix(routines): let an agent with the host-command grant manage every routine"
  ],
  "check": {
    "kind": "manual",
    "note": "upstream lets an agent with company-wide authority manage another agent's routine in a run no person directed (#4264)"
  }
}
```

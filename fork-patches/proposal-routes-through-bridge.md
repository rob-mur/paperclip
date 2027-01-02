# Let agent runs post proposals and standing check results

Bug fix. The server prompts ask agents for four calls that the bridge refused (MAC-4129). So an SSH agent could not finish a bar, automation or dashboard conversation, or report a standing check. The server still checks each one:

- `POST /api/issues/:id/bar-proposals`, `POST /api/issues/:id/automation-proposals` and `POST /api/issues/:id/dashboard-changes`: only the agent assigned to that conversation can propose.
- `POST /api/routines/:id/standing-check-results`: only the agent that runs the standing check can report on it.

Left out: accepting or declining a proposal. That is the person's decision, and no server prompt asks an agent to do it.

## Upstream

[#28552](https://github.com/paperclipai/paperclip/issues/28552), filed 2027-01-01 (MAC-4129)

## Remove when

Upstream's bridge allowlist has the four routes: the "proposal or standing check report" cases in `sandbox-callback-context-routes.test.ts` pass on the new tag without this commit

## Removal check

```release-track
{
  "subjects": [
    "Let agent runs post proposals and standing check results"
  ],
  "check": {
    "kind": "test",
    "files": [
      "packages/adapter-utils/src/sandbox-callback-context-routes.test.ts"
    ],
    "name": "admits a proposal or standing check report"
  }
}
```

# Let agent runs make the other calls that server prompts ask for

Bug fix. The server prompts ask agents for six calls that the bridge refused (MAC-4081). The server still checks each one:

- `POST /api/issues/:id/routine-suggestions`: only the task's assigned agent can offer a routine.
- `POST /api/responsibilities/:id/metrics/:metricId/readings`: only an agent working under the active responsibility.
- `PATCH /api/responsibilities/:id`: a run that the owner directed can change what the owner could. Any other run can send only `metricCurrent`, and only on an active responsibility that its agent works under.
- `POST /api/responsibilities/:id/links`: needs a run that the owner directed.
- `GET /api/companies/:id/responsibilities` and `GET /api/companies/:id/responsibility-areas`: need a run that a person directed, and show that person's own dashboard.

Left out, because no server prompt asks an agent to call them: create, delete, `file`, `unfile` and unlink for responsibilities, the writes to areas, and the link lookup. Setting or removing metrics, and accepting or declining a routine offer, are board-only on the server.

## Upstream

[#28506](https://github.com/paperclipai/paperclip/issues/28506), filed 2027-01-01 (MAC-4081)

## Remove when

Upstream's bridge allowlist has the six routes: the "server prompts ask for" cases in `sandbox-callback-context-routes.test.ts` pass on the new tag without this commit

## Removal check

```release-track
{
  "subjects": [
    "Let agent runs make the other calls that server prompts ask for"
  ],
  "check": {
    "kind": "test",
    "files": [
      "packages/adapter-utils/src/sandbox-callback-context-routes.test.ts"
    ],
    "name": "admits a call the server prompts ask for"
  }
}
```

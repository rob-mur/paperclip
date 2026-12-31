# Let agent runs fall back to other environments when the default one is off

Carried feature. An agent can list fallback environments after its default one (`runtimeConfig.fallbackEnvironmentIds`). Each environment can have `capacity.maxConcurrentRuns` and `capacity.admissionCommand`; a run goes to the first environment that has room and admits it, and the environment that ran the task last time is tried first. Used so runs move to the work laptop or `dev-3` when `dev-1` is off (MAC-26). When no environment takes the run, its error names why for each one: "N of M run slots taken" with the runs that hold them, or "admission check … refused it". Before, both read "has no free run slot", so an offline machine looked like a stuck slot (MAC-2588). Fork-only: `environment-overflow-refusals.test.ts` covers it and stays out of the removal check. Port of upstream's open PR. Owner's word on 2026-12-10 (MAC-26)

## Upstream

PR [#17402](https://github.com/paperclipai/paperclip/pull/17402), open since 2026-10-24; same need as issue [#23973](https://github.com/paperclipai/paperclip/issues/23973)

## Remove when

The new upstream stable tag contains #17402 or an equal change: `environment-overflow.test.ts` passes on the new tag without this commit

## Removal check

```release-track
{
  "subjects": [
    "Let agent runs fall back to other environments when the default one is off"
  ],
  "check": {
    "kind": "test",
    "files": [
      "server/src/services/heartbeat/environment-overflow.test.ts"
    ]
  }
}
```

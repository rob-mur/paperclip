# Do not start the process of a run stopped during adapter preparation

Bug fix. A run stopped while its adapter is still preparing (for example syncing an SSH workspace) no longer starts its process. Before, `claude_local` ignored the abort signal, spawned about 10 s after the Stop and recorded a process identity that cleared the run's stop evidence; the process then ran to the end and Retry waited for it (MAC-2023, MAC-2124). `abortRunPreparation` now records a per-run spawn stop in adapter-utils; `runChildProcess` checks it right before `spawn()` and rejects with `RunStoppedBeforeSpawnError`, and a child that already started gets SIGTERM, then SIGKILL. Owner's word on 2026-12-21 (MAC-2124)

## Upstream

[#15154](https://github.com/paperclipai/paperclip/issues/15154), open since 2026-10-05; same race, confirmed there on `claude_local`

## Remove when

Upstream fixes #15154: on the new tag without this commit, a run stopped while `claude_local` prepares never spawns and keeps its stop evidence. Check by hand at the weekly fork check, because our tests use names only this patch adds

## Removal check

```release-track
{
  "subjects": [
    "Do not start the process of a run stopped during adapter preparation"
  ],
  "check": {
    "kind": "manual",
    "note": "upstream stops runChildProcess from spawning for a run cancelled during preparation (#15154); our test imports names only this patch adds, so check by hand at the weekly fork check"
  }
}
```

# Stop the remote process group when an SSH agent run is stopped

Bug fix. SSH runs: stopping a run also stops the remote agent's process group; a finished Claude run stopped by Paperclip's own cleanup counts as a success and is never labelled `claude_auth_required` (MAC-111); releasing an SSH lease kills what is left of the run on the host and records a verified stop, so Retry after a stopped SSH run starts a new run (MAC-157); pausing an agent asks the host again for a cancelled SSH run whose lease was released without that verified stop, so the pause finishes once the host confirms (MAC-203). A test-only commit changes upstream's cleanup cases in `execute.max-turns-classification.test.ts` (from #17229) to expect this clean exit (MAC-1039). Owner waived the week on 2026-12-08

## Upstream

[#24230](https://github.com/paperclipai/paperclip/issues/24230). Split into 4 upstream PRs (MAC-941), not merged: [#25062](https://github.com/paperclipai/paperclip/pull/25062) process group, opened 2026-12-14; [#25071](https://github.com/paperclipai/paperclip/pull/25071) Claude success after cleanup, opened 2026-12-14; [#25072](https://github.com/paperclipai/paperclip/pull/25072) verified stop on lease release, opened 2026-12-14; [#25239](https://github.com/paperclipai/paperclip/pull/25239) pause re-checks the stop, stacked on #25072, opened 2026-12-15

## Remove when

Upstream stops the remote process group for SSH targets on terminal cleanup, timeout and cancel, no longer fails or auth-labels a successful Claude result stopped by its own cleanup, and records a verified stop for SSH leases so Retry after a stopped SSH run starts a new run and a pause after a cancelled SSH run finishes

## Removal check

```release-track
{
  "subjects": [
    "Stop the remote process group when an SSH agent run is stopped",
    "test(claude-local): upstream cleanup cases expect patch 4's clean exit (MAC-1039)"
  ],
  "check": {
    "kind": "manual",
    "note": "needs a real SSH host; checked at the weekly fork check"
  }
}
```

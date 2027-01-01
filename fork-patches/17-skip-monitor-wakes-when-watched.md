# Skip monitor wakes when the watched PR or CI has not changed (#20)

Carried feature. A monitor can list the pull or merge requests it watches (`executionPolicy.monitor.targets`, each `{forge, repo, pr}` on Forgejo, GitHub or GitLab; the runner `set_task_monitor` tool accepts them). A scheduled check then reads them first and skips the agent run, without using up an attempt, while the head, state, CI (GitHub check runs and commit statuses, every page), review and comment count are unchanged, CI is not failing and the base branch has not moved under a finished CI. First check, last attempt, timeout, a forge read error, 24 skips in a row and all targets merged or closed always wake the agent. Each skip doubles the next interval up to 1 hour. The server reads a forge only at its operator origin (`PAPERCLIP_MONITOR_<FORGE>_BASE_URL`, default `api.github.com` and `gitlab.com`, none for Forgejo), and only for repos the operator lists in `PAPERCLIP_MONITOR_<FORGE>_REPOS` (any other repo wakes the agent), with no redirects, 4 monitors at a time under a 30 second limit, and each target once per tick, so a target cannot make the server call another host or read another repo with the server token (SSRF review on the upstream PR, MAC-1724). A monitor lists at most 20 targets. "Check now" waits at most 5 seconds for the forge, then wakes the agent (MAC-4136). Monitors without targets work as before. Saves about 28M tokens a month (MAC-572, MAC-604). Owner's word on 2026-12-10 (MAC-572)

## Upstream

PR [#24443](https://github.com/paperclipai/paperclip/pull/24443), opened 2026-12-10 (owner approved with the feature, MAC-572 / MAC-490); review answered 2026-12-17 and 2026-12-18 (MAC-1724)

## Remove when

Upstream skips an unchanged scheduled monitor check for declared PR targets: `issue-monitor-change-gate-scheduler.test.ts` "skips an unchanged target without a run or an attempt…" passes on the new tag without this commit

## Removal check

```release-track
{
  "subjects": [
    "Skip monitor wakes when the watched PR or CI has not changed (#20)"
  ],
  "check": {
    "kind": "test",
    "files": [
      "server/src/__tests__/issue-monitor-change-gate-scheduler.test.ts"
    ],
    "name": "skips an unchanged target without a run or an attempt and backs off the next check"
  }
}
```

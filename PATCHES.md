# Local patches on this fork

This fork runs Paperclip on our own server. Branch `master` mirrors upstream
`paperclipai/paperclip` and carries nothing of ours. Branch `rob/patches` is an
upstream stable release tag with our patches on top, one commit per patch.
The server runs `rob/patches`. Branch `rob/patches-main` is the same patches on
upstream's newest `master`; the server does not run it (see "Following
upstream main").

## Rules

The goal: stay close to stock. Each patch fixes a bug or gives us something our
use cases need, and each one follows an upstream issue or PR, so we know when it
can come out. There is no limit on the number of patches, and the count is never
a reason to ask the owner (owner, 2026-12-09, MAC-357; again 2026-12-30,
MAC-3779). Assess each patch on its own with the entry rules below.

The Paperclip Maintainer agent does these without asking the owner: merge
fork PRs, rebase `rob/patches`, drop patches that upstream has fixed, and tag,
drain, deploy or roll back (owner, 2026-12-10, MAC-490).

### Entry rules

A patch goes in only when all of these are true:

1. **It is a bug fix, or our use cases need it.** If it is neither, leave it
   out. Something our use cases need that is not a bug fix goes in as a carried
   feature (see below).
2. **A bug fix follows an upstream issue about this bug.** A mention on another
   issue is not enough. The patch can go in as soon as that issue is filed.
   There is no wait for upstream first (owner, 2026-12-10, MAC-513).
3. **Its removal rule is a test.** `Remove when:` names a check that can pass
   on a later upstream tag without our commit.

A patch that meets these rules goes in without asking the owner (owner,
2026-12-30, MAC-3779).

### Carried features

We carry a feature or permission when our use cases need it (owner,
2026-12-09, MAC-357; 2026-12-30, MAC-3779). Each carried feature:

- names the use case that needs it in its ledger row,
- has an upstream PR that proposes it. The owner's word on the feature also
  approves that PR (owner, 2026-12-10, MAC-490). If the feature went in without
  the owner's word, ask before you open the PR, and
- comes out when upstream merges that PR or an equal change, or when the
  owner drops it.

If upstream closes the PR or says it will not take the feature, the owner
decides whether we keep it.

### Commits

- Each patch is one commit. Its message has two trailers:
  - `Upstream:` the upstream issue or PR.
  - `Remove when:` the exact condition that lets us drop it.
- Patches that make the same kind of change for the same reason share one
  commit, for example routes added to the bridge allowlist. Its `Remove when:`
  lists each part. When upstream fixes one part, edit the commit to take that
  part out. Drop the commit when no part is left.
- A backport is a cherry-pick of a fix that upstream has already merged. Its
  commit has a `Backport-of:` trailer with the upstream PR, and its
  `Remove when:` is the first upstream stable tag that contains that PR.
- Nothing from this fork goes upstream without the owner's word on that exact
  item.

### Checks

- The Paperclip Maintainer checks the patches each week: each patch's upstream issue or PR,
  each `Remove when:` condition, and whether a new upstream stable tag is out.
  It reports what changed to the owner.
- If upstream closes a patch's issue as "won't fix", or changes the design, the
  owner decides whether the patch stays.
- Soft signal, not a gate: if a rebase has conflicts in more than 2 patches,
  the owner reviews the whole list. The number of live patches is for reports
  only. Count them (backports left out) with:
  `git log --format=%B --invert-grep --grep='^Backport-of:' <tag>..rob/patches | grep -c '^Remove when:'`

## Following upstream

The release track does this. It is the `release-track.yml` workflow on branch
`ci/patch-gate`, and its README there explains each step. The Paperclip
Maintainer's daily routine starts it once a day.

1. **Find a new tag.** The track takes the newest upstream stable tag
   (`vX.Y.Z`, never a canary or a beta). If `rob/patches` is already on that
   tag, the run stops there.
2. **Check each `Remove when:`.** The `release-track` block below gives each
   row's check:
   - `ancestor`: the row can go when the tag contains that upstream commit.
   - `test`: the track copies our test files onto the clean tag and runs
     them. The row can go when they pass there without our commit.
   - `manual`: no automatic check. The weekly fork check looks at it.

   A row whose check passes is dropped: its commits leave the stack, and its
   line leaves the table and the block.
3. **Rebase.** The track replays the stack onto the tag on the branch
   `release-track/candidate`. Merges flatten into one line, each `fixup!`
   commit folds into its patch, and commits that change only this file are
   replaced by one ledger commit at the end. Upstream's SDK public input
   pins (`tests/runner-e2e/source-sdk-public-inputs.json`) are generated:
   the track keeps upstream's side of a conflict in them, then reruns
   `source-sdk-public-inputs.mjs --write` and commits the result before the
   ledger commit. A patch that changes `packages/shared/src` or the plugin
   SDK does not need to merge the pins by hand. Rebase, not merge, so the
   patches stay a short list that is easy to read and to drop:
   `git log <tag>..rob/patches`.
4. **Gate.** The patch gate runs on the candidate with the tag as its base.
5. **Ship.** If the rebase is clean and the gate passes, `rob/patches` moves
   to the candidate and gets the tag `v<upstream version>-rob.<n>`, for
   example `v2026.1207.0-rob.1`. The Paperclip Maintainer then deploys it with
   `deploy-paperclip.sh` and checks the server's health. The server does not
   update by itself.
6. **Stop on a failure.** On a conflict or a gate failure, `rob/patches`
   stays where it is. The run report names the patch, the upstream commit
   that broke it (a bisect over the upstream range) and the gate output. The
   Paperclip Maintainer opens a fix task from it. If the fix changes what a
   patch does, the owner decides.

When you add or change a patch, keep its entry in the block in step: the
commit subjects and the check. A subject that is not in the stack shows up in
the run report.

### One gate at a time

Dispatch at most one patch gate at a time, upstream ports included, and wait
for it to end before you dispatch the next. GitHub Free runs at most 20 jobs
at a time for the whole account, and one gate has about 40 lane jobs. On
2026-12-12, twelve upstream-port gates dispatched at once held every slot for
hours, and fork PR CI waited behind them (MAC-969). The gate now refuses a
dispatch while an older gate, release track or main track run is queued or in
progress, and one gate holds at most 10 job slots (MAC-970, README on
`ci/patch-gate`, "Running it").

## Following upstream main

The main track gives the owner a build of upstream's newest work with our
patches, and it warns us when upstream work is about to break a patch, before
that work reaches a stable tag. It is the `main-track.yml` workflow on branch
`ci/patch-gate` (README there, "Main track"). The Paperclip Maintainer's
daily routine starts it once a day, after the release track.

1. **Rebase.** The track replays `rob/patches` onto the tip of upstream
   `master`, the same way as the release track. Of the removal checks it runs
   only the `ancestor` ones: a row whose upstream commit is already on
   `master` is left out of the main build, as the release track will drop it
   from the first stable tag with that commit (MAC-1035). It drops nothing
   from `rob/patches`: patches come out only on the release track. If upstream and `rob/patches` have not
   changed since the last main build, the run stops there.
2. **Gate.** The patch gate runs on the result, with the upstream commit as
   its base.
3. **Publish.** If no patch conflicts and the gate passes, the result goes to
   `rob/patches-main` and gets the tag
   `v<version>-main.<short upstream sha>-rob.<n>`, for example
   `v2026.1211.0-main.1943c69-rob.1`. `<version>` is the stable version
   upstream is heading for (from its newest canary tag), or the date.
   **The server does not take this build.** It stays on `rob/patches` until
   the owner says otherwise.
4. **Warn.** For each patch that conflicts or regresses, the Paperclip
   Maintainer opens one early-warning task with the upstream commit that broke
   it (for a gate regression, the upstream range since the last main build).
   It opens no second task for a patch while one is still open. A patch that
   fails only because a broken patch it builds on was taken out gets no task
   of its own; the run report lists it. These tasks
   do not block the release track: it hits the same break only when a stable
   tag contains the upstream commit.

## Current patches

| # | Patch | Upstream | Remove when |
|---|-------|----------|-------------|
| 1 | Bug fix. Inbox lists open questions on tasks you are responsible for, and task navigation counts them as unread (MAC-92, MAC-244) | [#24370](https://github.com/paperclipai/paperclip/issues/24370), filed 2026-12-09 (MAC-357); fix in [#24672](https://github.com/paperclipai/paperclip/pull/24672), not merged (MAC-940) | Upstream Mine inbox lists an open-recipient pending request to the task's responsible person: `inbox-mine-candidates.test.ts` "lists an agent-created task with an open question…" passes on the new tag without this commit |
| 2 | Carried feature. Agent runs can read and save instruction files through the bridge (MAC-94). Owner waived the week on 2026-12-08 (MAC-111) | PR [#24373](https://github.com/paperclipai/paperclip/pull/24373), opened 2026-12-09; also listed under "Related problems" in [#24230](https://github.com/paperclipai/paperclip/issues/24230) | Upstream bridge allowlist has GET/PUT `/api/agents/:id/instructions-bundle[/file]`: `sandbox-callback-bridge.test.ts` allows them on the new tag without this commit |
| 3 | Carried feature. Agents that manage a run's agent can cancel that run; in practice only Chief of Staff (MAC-111). Owner waived the week on 2026-12-08 | Issue [#24371](https://github.com/paperclipai/paperclip/issues/24371), filed 2026-12-09, asks upstream whether to allow it. PR [#25073](https://github.com/paperclipai/paperclip/pull/25073), opened 2026-12-14 (MAC-951), not merged. Also listed under "Related problems" in [#24230](https://github.com/paperclipai/paperclip/issues/24230); upstream blocks this route on purpose | Upstream lets an agent with `tasks:manage_active_checkouts` cancel a run through the bridge (`POST /api/heartbeat-runs/:id/cancel`) |
| 4 | Bug fix. SSH runs: stopping a run also stops the remote agent's process group; a finished Claude run stopped by Paperclip's own cleanup counts as a success and is never labelled `claude_auth_required` (MAC-111); releasing an SSH lease kills what is left of the run on the host and records a verified stop, so Retry after a stopped SSH run starts a new run (MAC-157); pausing an agent asks the host again for a cancelled SSH run whose lease was released without that verified stop, so the pause finishes once the host confirms (MAC-203). A test-only commit changes upstream's cleanup cases in `execute.max-turns-classification.test.ts` (from #17229) to expect this clean exit (MAC-1039). Owner waived the week on 2026-12-08 | [#24230](https://github.com/paperclipai/paperclip/issues/24230). Split into 4 upstream PRs (MAC-941), not merged: [#25062](https://github.com/paperclipai/paperclip/pull/25062) process group, opened 2026-12-14; [#25071](https://github.com/paperclipai/paperclip/pull/25071) Claude success after cleanup, opened 2026-12-14; [#25072](https://github.com/paperclipai/paperclip/pull/25072) verified stop on lease release, opened 2026-12-14; [#25239](https://github.com/paperclipai/paperclip/pull/25239) pause re-checks the stop, stacked on #25072, opened 2026-12-15 | Upstream stops the remote process group for SSH targets on terminal cleanup, timeout and cancel, no longer fails or auth-labels a successful Claude result stopped by its own cleanup, and records a verified stop for SSH leases so Retry after a stopped SSH run starts a new run and a pause after a cancelled SSH run finishes |
| 5 | Carried feature. Agents can install plugins when an instance admin turns on "Can install plugins" for them; off for every agent by default (MAC-134). The grant counts only while the user who saved it is an instance admin, so invite defaults and plugins cannot open it (MAC-422). Invite defaults drop it and the generic grant writers refuse it, as for row 45 (MAC-3567). A company import never saves it, and only a standard agent key can use it: `skill_test` and `task_bridge` keys get 403. When the run or key has a responsible user, that user must be an instance admin too, and the agent page shows the switch as on only while the grant works (MAC-1725). An agent whose effective trust is not standard (a low-trust review agent, run or task, or a denied policy) gets 403 (MAC-1777). An agent's npm install cannot change or remove a package that is already installed: the loader checks the new lockfile in a staging directory first (MAC-3571). Installs, upgrades and uninstalls write the plugin folder one at a time, so two overlapping agent installs cannot undo each other (MAC-3634). Owner waived the week on 2026-12-08 | PR [#24414](https://github.com/paperclipai/paperclip/pull/24414), opened 2026-12-10, for issue [#24238](https://github.com/paperclipai/paperclip/issues/24238) | Upstream lets an agent with an explicit grant install a plugin through the bridge (`POST /api/plugins/install`) |
| 6 | Carried feature. Agent runs can create a company skill through the bridge (MAC-89). The company skill policy still decides; agent edits stay refused | PR [#24413](https://github.com/paperclipai/paperclip/pull/24413), opened 2026-12-10 (owner approved, MAC-490); refs issue [#18941](https://github.com/paperclipai/paperclip/issues/18941), open since 2026-11-04 | Upstream bridge allowlist has `POST /api/companies/:id/skills`: `sandbox-callback-bridge.test.ts` allows it on the new tag without this commit |
| 7 | Bug fix. SSH workspace and archive uploads fail only that transfer when ssh drops its stdin (EPIPE), instead of crashing the server and every run in flight (MAC-400). A directory sync also stops `tar` when ssh exits with an error, so the sync rejects and does not hang (MAC-942). A sync whose ssh or tar is stopped by a signal rejects instead of reporting success, and a dropped stdin rejects with ssh's own error, not a bare `write EPIPE` (Greptile on the upstream PR, MAC-1858) | PR [#24697](https://github.com/paperclipai/paperclip/pull/24697), opened 2026-12-12 (owner approved, MAC-154 / MAC-942), for issue [#11943](https://github.com/paperclipai/paperclip/issues/11943), open since 2026-08-22 | Upstream `syncDirectoryToSsh` and the SSH archive upload handle an error on ssh's stdin: `ssh-stdin-epipe.test.ts` passes on the new tag without this commit |
| 8 | Bug fix. SSH runs: workspace sync to and from the host skips build output (Git-ignored paths, and `node_modules`, `vendor`, `dist`, `build`, `out`, `coverage`, `.next`, `.turbo`, `.cache`, `target`, `.devenv`, `.direnv` outside Git checkouts) at any depth, including clones inside a plain issue folder and the project repositories of a plain workspace (review on the upstream PR, MAC-1167), so cargo `target/` dirs no longer fill the server disk (MAC-231). The scan runs Git with `core.fsmonitor` and hooks turned off, so a `.git` a run copied back cannot run a program on the server; a workspace that is a folder inside a checkout follows that checkout's Git rules; files the run newly tracks under a skipped path come back; and the restore sends its skip list to the host in a file, not in one command argument (review on the upstream PR, MAC-1957). Owner waived the week on 2026-12-09 | [#24368](https://github.com/paperclipai/paperclip/issues/24368), filed 2026-12-09; fix in [#25019](https://github.com/paperclipai/paperclip/pull/25019), not merged (MAC-943) | Upstream SSH workspace sync skips Git-ignored paths and heavy build dirs in both directions: `ssh-fixture.test.ts` "keeps build output and Git-ignored paths out of SSH sync…" passes on the new tag without this commit |
| 10 | Bug fix. The pending_cleanup sweep releases the lease of a dead SSH run once the host confirms none of the run's processes remain, so a task blocked by "has not released its environment lease" can continue (MAC-373). Uses the verified stop from patch 4 | [#15676](https://github.com/paperclipai/paperclip/issues/15676), open since 2026-10-09. PR [#25291](https://github.com/paperclipai/paperclip/pull/25291), stacked on #25072, opened 2026-12-15 (MAC-955), not merged | The SSH driver upstream cleans up a pending_cleanup SSH lease: `environment-run-lease-ownership.test.ts` "releases a stopped SSH run's lease…" passes on the new tag without this commit. If patch 4 is dropped first, rebuild this one on upstream's verified SSH stop |
| 11 | Bug fix. SSH runs: the queue bridge helper holds a host lease. The host worker renews it every 10 s, and the helper exits when it is older than 120 s, so a Paperclip server that dies without a clean shutdown no longer leaves one `paperclip-bridge-server.mjs` per run alive on the host (MAC-357) | [#24636](https://github.com/paperclipai/paperclip/pull/24636), opened 2026-12-12, for issue [#14704](https://github.com/paperclipai/paperclip/issues/14704) (open since 2026-11-01) | Upstream stops or expires the queue bridge helper after the host dies without a clean shutdown: a helper whose host is SIGKILLed exits on its own on the new tag without this commit |
| 12 | Bug fix. Plugin UI slots load minified plugin bundles (`}from"react"`) and show an error, with a link to the plugin's settings, when a module fails to load (PR #2). The rewrite skips strings, template literals, comments and regular expressions, so a bundle with `/from"react"/` still loads (MAC-1955, Greptile on #25037). The tokenizer is in its own module, `ui/src/plugins/import-specifiers.ts`, so `slots.tsx` stays under 1,000 lines (MAC-1198, Greptile on #25037). Added to the ledger on 2026-12-09 (MAC-357); its commit gets the trailers at the next rebase | PR [#25037](https://github.com/paperclipai/paperclip/pull/25037), opened 2026-12-13 (owner approved, MAC-154 / MAC-945), for issue [#6023](https://github.com/paperclipai/paperclip/issues/6023), open since 2026-05-15 | Upstream `rewriteBareSpecifiers` rewrites imports with no whitespace before the specifier: `slots-rewrite.test.ts` "rewrites the bare imports of a minified bundle" passes on the new tag without this commit |
| 13 | Bug fix. SSH runs: the queue bridge reads each request file as it is, without a second base64 pass, and its SSH output limit matches the bridge's 10 MiB envelope limit, so agents can upload files over about 580 KB (MAC-501, found on MAC-320). Port of upstream's open fix PR | [#14506](https://github.com/paperclipai/paperclip/issues/14506), open since 2026-09-29; fix in [#14533](https://github.com/paperclipai/paperclip/pull/14533), not merged | The new upstream stable tag contains #14533 or an equal fix: `ssh-fixture.test.ts` "forwards attachment uploads across the SSH queue size boundary…" passes on the new tag without this commit |
| 14 | Bug fix. A comment or a reassignment that wakes the agent on a task in review moves the task to in progress, so the board no longer shows "In review" while the agent works. Monitor checks, children-done and mention wakes still leave the task in review, and so does a comment wake that reports a lost review path, so upstream's review-path recovery still runs (MAC-506, MAC-687) | [#24417](https://github.com/paperclipai/paperclip/issues/24417), filed 2026-12-10; PR [#25051](https://github.com/paperclipai/paperclip/pull/25051), opened 2026-12-14 (owner: "Open when ready", 2026-12-12, MAC-946) | Upstream claims an `in_review` task for `issue_commented` and `issue_assigned` wakes: `heartbeat-auto-checkout.test.ts` "claims a review issue when a … wake starts new work on it" passes on the new tag without this commit |
| 15 | Carried feature. An agent can list fallback environments after its default one (`runtimeConfig.fallbackEnvironmentIds`). Each environment can have `capacity.maxConcurrentRuns` and `capacity.admissionCommand`; a run goes to the first environment that has room and admits it, and the environment that ran the task last time is tried first. Used so runs move to the work laptop or `dev-3` when `dev-1` is off (MAC-26). When no environment takes the run, its error names why for each one: "N of M run slots taken" with the runs that hold them, or "admission check … refused it". Before, both read "has no free run slot", so an offline machine looked like a stuck slot (MAC-2588). Fork-only: `environment-overflow-refusals.test.ts` covers it and stays out of the removal check. Port of upstream's open PR. Owner's word on 2026-12-10 (MAC-26) | PR [#17402](https://github.com/paperclipai/paperclip/pull/17402), open since 2026-10-24; same need as issue [#23973](https://github.com/paperclipai/paperclip/issues/23973) | The new upstream stable tag contains #17402 or an equal change: `environment-overflow.test.ts` passes on the new tag without this commit |
| 16 | Bug fix. An agent cannot close a task as done when its closing comment (or, when the update has none, the latest comment the same run posted on that task) asks the user to decide or act ("Your decision", "Tell me which…", "Should I…?"). The update is refused and the agent is told to post a question card and move the task to in review, so the ask reaches the inbox (MAC-500, real case MAC-483). An earlier ask the run settled itself no longer blocks, a native agent's final review approval is checked too, `~~~` fences and soft line breaks are handled, and the matcher's windows and input are bounded (Greptile and Superagent on the upstream PR, MAC-1958). Owner's word on 2026-12-10 (MAC-500) | [#24426](https://github.com/paperclipai/paperclip/issues/24426), filed 2026-12-10; PR [#25035](https://github.com/paperclipai/paperclip/pull/25035), opened 2026-12-13 (owner: "Open when ready", 2026-12-12, MAC-947); review answered 2026-12-20 (MAC-1958) | Upstream refuses or reroutes an agent's move to done whose closing comment asks the user for something: `issue-execution-policy-routes.test.ts` "agent closes an issue as done with an ask for the user" passes on the new tag without this commit |
| 17 | Carried feature. A monitor can list the pull or merge requests it watches (`executionPolicy.monitor.targets`, each `{forge, repo, pr}` on Forgejo, GitHub or GitLab; the runner `set_task_monitor` tool accepts them). A scheduled check then reads them first and skips the agent run, without using up an attempt, while the head, state, CI (GitHub check runs and commit statuses, every page), review and comment count are unchanged, CI is not failing and the base branch has not moved under a finished CI. First check, last attempt, timeout, a forge read error, 24 skips in a row and all targets merged or closed always wake the agent. Each skip doubles the next interval up to 1 hour. The server reads a forge only at its operator origin (`PAPERCLIP_MONITOR_<FORGE>_BASE_URL`, default `api.github.com` and `gitlab.com`, none for Forgejo), and only for repos the operator lists in `PAPERCLIP_MONITOR_<FORGE>_REPOS` (any other repo wakes the agent), with no redirects, 4 monitors at a time under a 30 second limit, and each target once per tick, so a target cannot make the server call another host or read another repo with the server token (SSRF review on the upstream PR, MAC-1724). Monitors without targets work as before. Saves about 28M tokens a month (MAC-572, MAC-604). Owner's word on 2026-12-10 (MAC-572) | PR [#24443](https://github.com/paperclipai/paperclip/pull/24443), opened 2026-12-10 (owner approved with the feature, MAC-572 / MAC-490); review answered 2026-12-17 and 2026-12-18 (MAC-1724) | Upstream skips an unchanged scheduled monitor check for declared PR targets: `issue-monitor-change-gate-scheduler.test.ts` "skips an unchanged target without a run or an attempt…" passes on the new tag without this commit |
| 18 | Carried feature. The Paperclip skill's `SKILL.md` keeps the hot path (about 50K characters, about 17K tokens, down from 84K) and moves 23 less common sections to `references/extended.md`, each listed under "Less Common Workflows" with when to read it. Saves about 64M weighted tokens a week (owner picked this lever on MAC-546, filed as MAC-570). The Generated Artifacts, Task Documents and Planning sections also move, to `references/artifacts.md`, `references/issue-documents.md` and `references/planning.md`, each with a one-line pointer in `SKILL.md` (owner approved, MAC-1673 lever 3, filed as MAC-1681). A small `paperclip-ask` skill (about 6K characters) holds the common steps: question cards, task monitors, task documents and the final disposition. Legacy adapters mount it by default next to the operational skill (`PAPERCLIP_ASK_SKILL_KEY` in `resolveLegacyPaperclipDesiredSkillNames`), and migration `0533_paperclip_ask_runtime_skill.sql` (0514 on `v2026.1207.0`, 0521 on `v2026.1214.0`; upstream `v2026.1221.0` already uses 0521–0532) adds it to the legacy skill list in `paperclip_agent_selects_runtime_skill` and `paperclip_skill_runtime_changed`, so a change to it invalidates their runtimes. The migration ends with a DO block that fails unless both functions list `paperclip-ask`. Without it, the startup history repair (`reconcilePendingMigrationHistory`) counts a file of `CREATE OR REPLACE FUNCTION` statements as applied when the functions merely exist, and records it without running it. That happened on production with 0521 (MAC-2926). If upstream redefines either function in a later migration, add a new fork migration after it that puts `paperclip-ask` back in the list and ends with the same check. `SKILL.md` drops to about 24K characters: the Heartbeat Procedure and Issue-Thread Interactions move to `references/heartbeat.md` and `references/interactions.md`. Every shipped skill's description is a trigger of 100 characters or fewer, and the full skill's triggers name only rare operations (delegating, subtasks, hiring, routines, approvals, costs), so a run that only asks, waits or closes loads the small skill (owner approved, MAC-1759, filed as MAC-1770). On a rebase conflict, put upstream's new text in whichever file holds that section now | PR [#24503](https://github.com/paperclipai/paperclip/pull/24503), opened 2026-12-11 (owner approved with the feature, MAC-546 / MAC-490) | Upstream `SKILL.md` is no larger than 55,000 characters and links each moved section: `paperclip-skill-utils.test.ts` "keeps SKILL.md small and points to every section moved…" passes on the new tag without this commit |
| 20 | Bug fix. A bundled skill (such as `paperclip`) moves to the files this build ships when they differ from the company head. The server publishes them as a new system version only when the head is a system version that is the newest non-release revision, and the shipped files match no saved version. A release snapshot or a version that a user or agent published stays the head (MAC-570). Owner's word on 2026-12-10 (MAC-570) | [#24477](https://github.com/paperclipai/paperclip/issues/24477), filed 2026-12-10 (MAC-570); fix in [#24482](https://github.com/paperclipai/paperclip/pull/24482) by another contributor, opened 2026-12-11, not merged. We track it and do not open our own PR (owner, 2026-12-12, MAC-948) | Upstream advances a system-published bundled head to new shipped files: `company-skills-service.test.ts` "publishes shipped files the company never had as the new head, once" passes on the new tag without this commit |
| 21 | Bug fix. Adapter skill sync removes only links into the Paperclip checkout's own `.agents/skills`, not every link whose target has `/.agents/skills/` in it. Before this, the opencode, gemini, pi, cursor and acpx adapters deleted every device skill that `npx skills` links from `~/.agents/skills` (`ralph*`, `forge-*`, `review-*`). Pi now reads its home when it runs, not at import, and the adapter tests that ran a real `execute()` (`adapter-cost-failure-paths.test.ts` and 6 others) use a temp `HOME`, so a test run no longer writes into the real `~/.claude`, `~/.gemini`, `~/.cursor`, `~/.pi` or `~/.codex` (MAC-724, MAC-725) | [#24501](https://github.com/paperclipai/paperclip/issues/24501), filed 2026-12-11. Owner's word on 2026-12-11 (MAC-725). Fix in [#24612](https://github.com/paperclipai/paperclip/pull/24612) by another contributor, opened 2026-12-12, not merged. We track it and do not open our own PR (owner, 2026-12-14, MAC-949; follow-up MAC-1350) | Upstream keeps a skills-home link into a `.agents/skills` dir outside the Paperclip checkout: `paperclip-skill-utils.test.ts` "keeps device skills that npx skills links into ~/.agents/skills" passes on the new tag without this commit |
| 22 | Bug fix. When the dispatch gate cancels a queued disposition repair before the agent starts, the run is recorded as never started, so recovery no longer holds the task and moves it to blocked after a clean finish (MAC-686, real case MAC-26). Port of upstream's open fix PR. Owner's word on 2026-12-10 (MAC-686) | [#16816](https://github.com/paperclipai/paperclip/issues/16816), open since 2026-10-19; fix in [#24384](https://github.com/paperclipai/paperclip/pull/24384), not merged | The new upstream stable tag contains #24384 or an equal fix: `heartbeat-disposition-repair-suppression.test.ts` passes on the new tag without this commit |
| 23 | Bug fix. The assigned-work sweep counts a run that a person stopped as their stop even after the task moves to another agent. Before, a board-stopped task under a no-replay hold was retried every 15 minutes forever, with no notice, once it was reassigned (MAC-637, real case MAC-6). Its refusal backoff half is row 32 since MAC-1036. Owner's word on 2026-12-10 (MAC-637) | [#24504](https://github.com/paperclipai/paperclip/issues/24504), filed 2026-12-11 (MAC-637); fix in [#24638](https://github.com/paperclipai/paperclip/pull/24638), not merged (MAC-950) | Upstream's sweep treats a board-stopped run as a person's stop after reassignment: `assigned-work-invariant.test.ts` "a run a person stopped still counts as their stop after the task moves to another agent" passes on the new tag without this commit. The commit's own `Remove when:` trailer still names the backoff test too; the ledger is the one to follow |
| 25 | Carried feature. The wake prompt shows each comment, document and summary body once. The "Fresh session handoff" block keeps the bodies it carries, except the wake comments that the wake prompt quotes as labelled requests (those get `bodyInWakeRequest`). The wake JSON refers to handoff bodies by ID (`bodyInHandoff`, `completedWorkInHandoff`), an interaction outcome that repeats `humanResponses` gets `resultInHumanResponses`, and JSON fields that are `null`, `false` or empty, and `updatedAt` equal to `createdAt`, are left out. Offline replay: about 16% less prompt text, about 20M weighted tokens a week (MAC-805 L3a, MAC-854). Owner picked this lever on MAC-805 (2026-12-11) | PR [#25236](https://github.com/paperclipai/paperclip/pull/25236), opened 2026-12-15 (MAC-1285); refs [#14211](https://github.com/paperclipai/paperclip/issues/14211), [#14330](https://github.com/paperclipai/paperclip/issues/14330) | Upstream shows each body once in the wake prompt: `prompt-once.test.ts` "shows each comment, summary and answer once and keeps every ID" passes on the new tag without this commit |
| 26 | Carried feature. A fresh agent session's first prompt leaves out the "Fresh session handoff" block, which repeats history the current request and continuation sections already carry (30.8% of wake prompt text). The instance setting `enableFreshSessionHandoff` (experimental, default off) puts it back without a deploy. Ships with MAC-854. Saves about 2.9M weighted tokens a day on top of MAC-854 (MAC-805 L3b, MAC-858). Owner's word on 2026-12-11 (MAC-805) | PR [#25074](https://github.com/paperclipai/paperclip/pull/25074), opened 2026-12-14 (owner approved with the feature, MAC-805 / MAC-490). Does not depend on row 25's PR | Upstream leaves the handoff block out of a fresh wake prompt by default: `native-session-handoff.test.ts` "leaves the handoff out without reading task history by default" (the test name in #25074) passes on the new tag without this commit |
| 27 | Bug fix. When the control plane cancels a `workspace_busy` retry before it starts, the retry counts as never run for any adapter, not only `paperclip_runner`. Before this, the retry of a `claude_local` run that waited for a free environment run slot got an "outcome unknown" hold, and each later wake and Retry was refused with `execution_reconciliation_required`. Patch 15 makes these waits more common (MAC-872, real case MAC-861). Owner's word on 2026-12-11 (MAC-872) | [#24530](https://github.com/paperclipai/paperclip/issues/24530), filed 2026-12-11 (MAC-872) | Upstream admits a cancelled `workspace_busy` retry whose parent is a `claude_local` workspace wait: `explicit-native-continuation.test.ts` "admits a fresh direction after a cancelled workspace retry of a claude_local run" passes on the new tag without this commit |
| 28 | Carried feature. A comment or background wake (monitor, retry, repair, recovery) for a task with no queued or running run waits a few minutes (5 by default) before its run starts. Later comment or background wakes for the same agent and task in that time join the held run. Assignments, approvals and runs a person starts by hand never wait. Instance → General has a switch for each kind and the minutes. Saved as `wakeHoldUntil` and `wakeHoldKind` on the queued run, so no migration (MAC-855). The waiting task shows which hold it is in and when the hold ends (MAC-1074). A run a person cancels while held ends cancelled, with no automatic retry (MAC-1074). Owner's word on 2026-12-11 (MAC-805) | PR [#25238](https://github.com/paperclipai/paperclip/pull/25238), opened 2026-12-15 (owner approved with the feature, MAC-805 / MAC-490) | The new upstream stable tag holds comment and background wakes the same way: `heartbeat-wake-hold.test.ts` passes on the new tag without this commit |
| 30 | Bug fix. A run that waits for a free workspace or environment run slot is retried every one to two minutes with no limit, and each retry counted as one hop in the chat control recovery proof. After about two hours the proof hit its 64-hop limit, came back unresolved, and the queued run was never claimed; continuation wakes on the same task stalled too. A `workspace_busy` retry hop no longer counts toward the limit (a separate cap of 4096 bounds the walk), other automatic retries still fail closed, and the claim logs why it keeps a run queued. 31 queued runs were stranded on 2026-12-13 (MAC-1138). Owner's word on 2026-12-13 (MAC-1132). Second route (MAC-1156): the assigned-work sweep can continue one task up to 6 times an hour with no end, and after 64 automatic continuations in a row the walk ran out and the next one stayed queued (2.5 days in the upstream report). The walk now steps over a whole run of plain continuations (same agent, automatic `issue_continuation_needed` or `issue_status_changed`, no retry or native parent, no chat action, no coalesced user cause) in one hop, to the newest run on the issue with any other cause. A walk that still runs out of hops fails the run at the claim with the unresolved code instead of keeping it queued, so upstream's test "defers exhausted automatic ancestry…" in `heartbeat-process-recovery.helper.ts` now expects the failure. Owner's word on 2026-12-20 (MAC-1156) | [#25015](https://github.com/paperclipai/paperclip/issues/25015), filed 2026-12-13 (MAC-1138); second route reported there on 2026-12-17 | Upstream clears a long workspace wait and a long continuation chain: `run-authority-read-projections.test.ts` "clears a run that waited for a free slot through more retries than the ancestry limit" and "clears a continuation after more automatic continuations in a row than the ancestry limit" pass on the new tag without this commit |
| 31 | Carried feature. On a self-hosted instance, `PAPERCLIP_LOCAL_PLUGIN_AUTOINSTALL` lists absolute plugin folders, separated by `:`. At each boot, before plugins load, the server installs each folder whose plugin is not installed and marks it `ready`, with no user and no HTTP call, the same way as bundled plugins. A present plugin is left as it is, except that a new version updates the stored manifest and `error` goes back to `ready`; an uninstalled plugin stays uninstalled; a bad folder logs an error and boot goes on. Lets immich-config install `rob.plan-usage` and `rob.gcp-alerts` with no manual step (MAC-959, MAC-960). Owner's word on 2026-12-12 (MAC-960) | [paperclipai/paperclip#25033](https://github.com/paperclipai/paperclip/pull/25033) (owner approved with the feature, MAC-960 / MAC-490) | Upstream installs operator-listed local plugin folders at boot: `local-plugin-autoinstall.test.ts` passes on the new tag without our commit |
| 33 | Bug fix. An agent cannot move a task to blocked unless the task has an unresolved blocking task, a pending card or approval, or a user assignee. An unblock note that the agent owns itself is not enough, because it reaches nobody's inbox. The error tells the agent to post a question or confirmation card and move the task to in review, or to use a monitor and in review for a wait on an outside system (a blocked task cannot keep a monitor). Board users are not changed. The Paperclip skill and the runner API example no longer show a self-owned blocker. Second route next to row 16 (MAC-961, real case MAC-177). Owner's word on 2026-12-12 (MAC-958) | Upstream issue [#24637](https://github.com/paperclipai/paperclip/issues/24637), filed 2026-12-12 (MAC-961) | Upstream refuses an agent's move to blocked whose only wait path is a self-owned unblock note: `issue-execution-policy-routes.test.ts` "rejects a move whose only wait path is a self-owned unblock note" passes on the new tag without this commit |
| 34 | Bug fix, CI only. When one workspace postinstall hook fails, `replayWorkspacePostinstalls` (`scripts/replay-workspace-postinstall.mjs`) now waits for the other hooks to exit before it fails. Before, it returned while they still ran, so the `policy` CI test removed its temp folder under a live hook and failed at random with `ENOTEMPTY`, and fork PRs could not go green. Came in with fork PR #2 (row 12) on 2026-12-09 as a CI repair; row 12's change did not cause the bug, so it has its own row (MAC-1203). Owner's word on 2026-12-14 (MAC-1203) | [#24338](https://github.com/paperclipai/paperclip/issues/24338), filed 2026-12-09 by someone else; closed 2026-12-20. Fixed upstream by [#24411](https://github.com/paperclipai/paperclip/pull/24411) (`946d44bce7`, on `master` since 2026-12-20, in canaries only, in no stable tag yet), which makes the same change (`Promise.allSettled`). Our commit conflicts with it on `master` (MAC-2114) | Upstream waits for every workspace hook before it fails: `.github/scripts/tests/ci-dependency-cache.test.mjs` "replay-workspace-postinstall discovers repo hooks…" passes on the new tag with our `alpha-late` check and without this commit. Expected with the first stable tag that contains `946d44bce7` (`git merge-base --is-ancestor 946d44bce7 <tag>`): on upstream `master` `0f9786307d` the check passes without our commit, and fails on `946d44bce7^` (MAC-2114). Drop the commit then, do not port it. The release track runs test checks with vitest, which cannot run this `node:test` file, so its check is `ancestor` `946d44bce7` (MAC-2150) |
| 35 | Carried feature. A task drain can exempt named agents: `POST /api/instance/task-drain` takes `exemptAgentIds`; their wakes, runs, timers and monitors go on while every other agent is held, and `GET` reports the list and leaves their runs out of `activeRuns`. A member who is not an instance admin sees only the exempt agents of their own companies, and each company's audit row names only its own. Before, a drain also held the replies to the agent the owner was working with (MAC-283, real case MAC-278). Owner's word on 2026-12-09 (MAC-283) | Issue [#24345](https://github.com/paperclipai/paperclip/issues/24345), filed 2026-12-09 (MAC-283); PR [#26589](https://github.com/paperclipai/paperclip/pull/26589), opened 2026-12-21 (MAC-2186), draft until its CI is green; its review fixes (c8b46787e, 32e63233f4) carried here on 2026-12-21 (MAC-2217); its security review fix (f9900f4ed) carried here on 2026-12-28 (MAC-3392) | Upstream `POST /api/instance/task-drain` accepts agents to exempt and dispatches their wakes during the drain: `heartbeat-task-drain-exemption.test.ts` and `task-drain-exemption-admission.test.ts` pass on the new tag without this commit |
| 36 | Bug fix, tests only. The GitHub webhook recovery test "reconstructs more than one page of GitHub recovery deadlines" moves fake time only to the coordinator's next wake, one batch at a time, and keeps the full request log. Before, it moved fake time 1 s per `vi.waitFor` poll, so on a slow runner the fixtures' first scan came due, sent `GET /app/hook/config`, and failed fork PR CI at random (MAC-436). Upstream PR #24055 plus the follow-up commit [`a36db5cc`](https://github.com/james8814/paperclip/commit/a36db5cceb0562e5a39defad90c7a9e87456ff61) that james8814 offered on it. Owner's word on 2026-12-14 (MAC-436) | PR [#24055](https://github.com/paperclipai/paperclip/pull/24055), opened 2026-12-07, not merged; no upstream issue | The new upstream stable tag has a merged fix for this test (#24055 or another), so its `github-webhook-recovery.integration.test.ts` no longer moves fake time 1 s per `vi.waitFor` poll. Drop the commit, do not port it |
| 37 | Carried feature. "Copy as markdown" on a task copies the title and description, then every comment in order with its author and timestamp (UTC). A task with no comments copies the same text as before. Comments load from the API at copy time, so the copy holds the whole thread, not only the part the page has loaded (MAC-1514). Owner's word on 2026-12-15 (MAC-8) | Issue [#24202](https://github.com/paperclipai/paperclip/issues/24202), filed 2026-12-08. No upstream PR yet: the owner decides that on its own (MAC-1514) | Upstream "Copy as markdown" on a task includes the comment thread with authors and timestamps |
| 38 | Carried feature. Agent runs can add a workspace to an existing project through the bridge (`POST /api/projects/:id/workspaces`), so an agent can attach a local folder with `git_worktree` isolation (MAC-89, MAC-186). The handler's project workspace write check still decides; project edits and workspace edits or deletes stay refused. Owner's word on 2026-12-09 (MAC-89, narrow fix; the owner chose to wait a week for upstream first) | PR [#25771](https://github.com/paperclipai/paperclip/pull/25771), opened 2026-12-17 (MAC-186), for issue [#24296](https://github.com/paperclipai/paperclip/issues/24296), filed 2026-12-09 | Upstream bridge allowlist has `POST /api/projects/:id/workspaces`: `sandbox-callback-bridge.test.ts` allows it on the new tag without this commit |
| 39 | Carried feature. The default agent prompt shows the "Connection tools:" block (about 2,460 characters, about 980 tokens) only when the wake may need it: the task has a `connection_intent` card, a connection card woke the agent, the task title, description or wake comments mention connecting, an integration, OAuth, credentials, secrets, API keys or access, or the wake has no task. The server sets `context.paperclipConnectionGuidance`, and the template renders it. "Task question guidance" in the task markdown is cut from about 1.1k characters to a short pointer to the "Historical questions" rule in the `paperclip-ask` skill (row 18), which now also has the rule on dismissed questions. On 14 Dec, 961 runs carried the block and 2 used it, both on connection tasks. Offline replay: about 1.0M weighted units a day, up to 1.5M with the guidance cut (MAC-1673 lever 1). Owner's word on 2026-12-16 (MAC-1673) | PR [#25535](https://github.com/paperclipai/paperclip/pull/25535), opened 2026-12-16 (MAC-1706); no upstream issue | Upstream leaves the connection block out of an ordinary wake prompt by default. Check by hand: render the default prompt template for a task wake with no connection card or connection text on the new tag without this commit |
| 40 | Carried feature. Plan-billed runs are stored at $0, so the Costs page, each agent, the dashboard, each project and a task's cost summary also show an "API-equivalent" cost: the usage at API prices, from the price Claude Code reported for the run or a list-price table (Opus 5.6 and 5.5: $4 / $0.20 / $8 / $20 per million input / cached input / cache write / output tokens). A Claude or GPT model that is not in the table, but is newer than a listed version of its family, takes the price of the newest listed version, and the Costs page names it as "price assumed" (MAC-3878). Worked out at read time; spend, budgets and accounting do not change, and there is no migration (MAC-1689). A cost event without a project counts toward its task's current project, so usage moves out of "Unattributed" when the task gets a project later; the stored event does not change. The dashboard has a "This month at API prices" panel with the top projects and agents and their share, and the Costs page sorts its agent and project lists by API-equivalent cost first, with a toggle for spend or tokens. Plan usage reported after a run closed is priced from the list-price table, and the project and task figures are read in the same snapshot as their rows (Greptile on #25518, MAC-2558). Port of upstream's open PR #22745 for agents, dashboard and total, plus our extension for projects, tasks, the dashboard panel and the sort. Owner's word on 2026-12-16 (MAC-1689) | PR [#22745](https://github.com/paperclipai/paperclip/pull/22745) by another contributor, open, not reviewed (agents, dashboard, total). Our extension: PR [#25518](https://github.com/paperclipai/paperclip/pull/25518), opened 2026-12-16, stacked on #22745 | Upstream merges #22745 and #25518 or an equal change, with the task-project fallback, the dashboard panel and the sort: `server/src/__tests__/api-equivalent-costs.test.ts`, `ui/src/lib/cost-ranking.test.ts` and `ui/src/components/ApiEquivalentTopPanel.test.tsx` pass on the tag without our commits |
| 41 | Bug fix. Agent runs can read agent commentary through the bridge (`GET /api/companies/:id/agent-commentary` and `GET …/agent-commentary/:id`). The server still decides: an agent reads its own entries, and every entry only with `commentary:view`. Before this, no sandboxed agent could read commentary back, even with the grant (MAC-1708). Owner's word on 2026-12-16 (MAC-1708) | [#25536](https://github.com/paperclipai/paperclip/issues/25536), filed 2026-12-16 (MAC-1708) | Upstream bridge allowlist has both GET commentary routes: `sandbox-callback-bridge.test.ts` allows them on the new tag without this commit |
| 43 | Bug fix. A provider usage limit on the host's own sign-in holds only runs on the same harness. Claude Code and Codex sign in to different accounts, so a Codex limit no longer cancels the agent's Claude runs with `provider_limit_wait`, and the reverse. Each limit or success row takes its harness from the adapter dispatch recorded when the run was claimed and, on the runner, the provider it ran (the same names as `aiRoutingHarness`). A row with no recorded harness applies to every harness, as before. Real case: a Codex limit held the Paperclip Maintainer's Claude runs for two hours on 2026-12-17 (MAC-1762, found on MAC-1699). Owner asked for the fix on 2026-12-17 (MAC-1699) | Issue [#25856](https://github.com/paperclipai/paperclip/issues/25856), filed 2026-12-17 (MAC-1762); owner's word 2026-12-17 (MAC-1762) | Upstream keys host-account limit evidence by harness: `provider-limit-harness.test.ts` passes on the new tag without this commit |
| 45 | Carried feature. Agent runs can update an agent through the bridge (`PATCH /api/agents/:id`). An agent that an instance admin gives "Can configure any agent, host commands included" (`agents:configure_host_commands`, flag `canConfigureAgentHostCommands`) can also change host-command settings (local adapter `extraArgs`, `command`, `args`, `cwd`, `env` and workspaceStrategy commands) on any agent in its company. On that route the grant also stands in for `agents:configure`, and an agent needs it for any change, to the environment or the adapter, that moves an agent from a sandbox, plugin or SSH environment, a Cursor Cloud runner, an external bridge (Dot, Grok Bot or Muse, including Dot with workspace access, whose workspace commands run only inside bubblewrap), or an adapter that starts no host process (`cursor_cloud`, `openclaw_gateway`, `headless`, `http`), onto the host (no environment and no instance default, or a `local` one), checked on the agent as it will be saved and before anything is saved, so a sandboxed run cannot leave its sandbox and a refused change leaves no secret behind. A runner-only change such as `{ runner: "paperclip" }` checks the grant too, so a grant holder can convert a legacy agent with a saved `cwd` (Greptile and Superagent on #26590, MAC-3394). Other changes need only `agents:configure` (MAC-3394). The same grant lets the agent save a company skill file through the bridge (`PATCH /api/companies/:id/skills/:id/files`) when the skill policy denies it by default. An explicit deny rule still wins. Same conditions as row 5: off by default, counts only while the user who saved it is an instance admin (on a Cloud-managed instance, read from Cloud's current owner authority), a company import never saves it, only a standard key can use it, only an unscoped grant counts, invite defaults drop it, the generic member-permission, agent permission-grant and plugin grant APIs refuse it, and saving other grants through them keeps it (MAC-3394), and a responsible user on the run must be an instance admin too. Other operator-only refusals stay (MAC-1782). An instance admin can also turn on "Can press Retry on tasks" for an agent (flag `canRetryTasks`): it saves upstream's `tasks:retry` grant unscoped, clearing any saved scope, with that admin as grantor, and the bridge admits `POST /api/issues/:id/retry`, so the agent's run presses Retry as that person, at most 3 times per task a day, never on chat tasks (MAC-1782). Owner's word on 2026-12-18 (MAC-1772) | [#26590](https://github.com/paperclipai/paperclip/pull/26590), opened 2026-12-21 (carried feature, owner approved with the feature, MAC-490, MAC-2187) | Upstream lets an agent with an explicit grant PATCH another agent's adapterConfig host-command keys (extraArgs) and save a company skill file through the bridge, and lets a board user save `tasks:retry` for an agent from the agent page with the bridge admitting `POST /api/issues/:id/retry` |
| 46 | Bug fix. An agent key can switch an agent between `claude_local` and `codex_local` when the agent has saved `env` or `cwd`. Both adapters run on the same host, so the guard no longer refuses the values the server carries across. Claude launch args (`extraArgs`) stay out of Codex. On each switch, `extraArgs` and `env` come back exactly from the agent's last configuration revision on the target adapter, so an `env` override added on Codex does not reach Claude; a redacted copy that differs from the current value refuses the switch, unless the request sets that key itself (MAC-2552). Skill override states (`on`, `off`, `user-invocable-only`) under `skillOverrides` in a `--settings` launch arg are no longer redacted when the skill name contains a secret word such as "token", so the saved copy stays exact (MAC-2552). An `aiConnection` that does not fit the target adapter is dropped from `runtimeConfig` unless the request sets one. An agent key still cannot set new `extraArgs` or `env`, and a switch from `paperclip_runner` onto a local adapter keeps the full check (MAC-1754, MAC-1753). Owner's word on 2026-12-17 (MAC-1754) | [#25857](https://github.com/paperclipai/paperclip/issues/25857), filed 2026-12-17 (MAC-1754) | `agent-permissions-routes.test.ts` "claude_local and codex_local switches by an agent key (MAC-1754)" passes on the new tag without this commit |
| 47 | Bug fix. Codex CLI runs on an SSH environment with remote host authentication use the worker's existing login. The VPS credential check previously blocked the provider switch from running Codex on dev-1 (MAC-1699). | [#24183](https://github.com/paperclipai/paperclip/pull/24183), open | The SSH host-auth case in `server/src/__tests__/heartbeat-project-env.test.ts` passes on the new tag without this commit |
| 48 | Carried feature. Before each fresh Claude session, the runner starts Claude Code once on the run's host with the agent's own flags, an API address that refuses connections and no retries, reads the exact skill listing from the session file, and deletes that file (no model call, no tokens, about 0.4 to 1.5 s). It puts that listing in the system prompt under "Skills you can invoke" and starts the run with `SLASH_COMMAND_TOOL_CHAR_BUDGET=1`, so Claude Code lists every skill, plugin skills included, by name only. The section is the listing's own text, so it stays byte-stable between runs of one agent. A resumed session hides descriptions only if it started with the listing (`skillListingInSystemPrompt` in the session params). If the probe fails, or the agent uses Bedrock, Vertex or Foundry, the run starts as before. Saves about 0.8M weighted units a day (MAC-1759 lever C, MAC-1789). Owner's word on 2026-12-18 (MAC-1759, design picked on MAC-1789) | Upstream PR paperclipai/paperclip#26120 (carried feature, owner approved with the feature, MAC-490) | Upstream puts Claude Code's skill listing in the cached system prompt. Check by hand: on the new tag without this commit, a fresh run's first request carries skill descriptions only in the system block |
| 49 | Bug fix, tests only. The runner-e2e test "does not accept cancelled status as native Stop acknowledgement" (`tests/runner-e2e/github-review-journey.test.ts`) gives `stopOwnedGitHubReviewRun` a 1 s deadline instead of 1 ms. With 1 ms the deadline could pass during the first run read and the cancel request, so `awaitJourneyCondition` never polled and the test failed at random with only one `GET`, failing fork PR CI. Owner's word on 2026-12-21 (MAC-2150, MAC-2218) | [#26593](https://github.com/paperclipai/paperclip/issues/26593), filed 2026-12-21 (MAC-2150) | The upstream test no longer passes a 1 ms deadline, or `awaitJourneyCondition` checks once before it looks at the deadline. Check by hand: our commit is the fix, so the test passes on any tag most of the time |
| 50 | Bug fix, tests only. The e2e test `mobile-card-scroll.spec.ts` dismisses a Paperclip announcement through a "Dismiss announcement" locator handler, as `board-attachment-receipts.spec.ts` does, and checks the card is visible before each touch swipe so the handler gets its turn (raw CDP touch events skip locator handlers). Before, the e2e server loaded the live announcement feed, and the "Introducing Slack" announcement could open over the approval card on the mobile viewport. The swipes then landed on it, the card stopped scrolling and the Chat case failed at random in `e2e shard (3/4)`; on 2026-12-21 it failed on 4 fork PRs (MAC-2214). Owner's word on 2026-12-21 (MAC-2214) | [#26594](https://github.com/paperclipai/paperclip/issues/26594), filed 2026-12-21 (MAC-2214) | The new upstream stable tag has a merged fix for #26594: its `mobile-card-scroll.spec.ts` dismisses or waits out the announcement, or its e2e web server no longer loads the live announcement feed. Drop the commit, do not port it |
| 51 | Bug fix. A run stopped while its adapter is still preparing (for example syncing an SSH workspace) no longer starts its process. Before, `claude_local` ignored the abort signal, spawned about 10 s after the Stop and recorded a process identity that cleared the run's stop evidence; the process then ran to the end and Retry waited for it (MAC-2023, MAC-2124). `abortRunPreparation` now records a per-run spawn stop in adapter-utils; `runChildProcess` checks it right before `spawn()` and rejects with `RunStoppedBeforeSpawnError`, and a child that already started gets SIGTERM, then SIGKILL. Owner's word on 2026-12-21 (MAC-2124) | [#15154](https://github.com/paperclipai/paperclip/issues/15154), open since 2026-10-05; same race, confirmed there on `claude_local` | Upstream fixes #15154: on the new tag without this commit, a run stopped while `claude_local` prepares never spawns and keeps its stop evidence. Check by hand at the weekly fork check, because our tests use names only this patch adds |
| 52 | Bug fix. Short SSH commands (`runSshCommand`) share one SSH connection per host and connection config (`ControlMaster=auto`, `ControlPersist=60`, keepalives every 5 s, socket in a private 0700 directory). Before, each call made a new login; the callback bridge makes several per agent API request, so nine SSH runs made about 10 logins a second, every agent API call waited 2.5–3.5 s, about 1,000 bridge requests timed out in 30 minutes, and the ssh children used about half of the server's CPU (MAC-2368, MAC-2383). Owner's word: yes (owner, 2026-12-22, MAC-2383) | [#22048](https://github.com/paperclipai/paperclip/issues/22048), filed upstream; our evidence comment 2026-12-09 (MAC-316) | Upstream `runSshCommand` reuses one connection: ten sequential calls open at most one new sshd connection on the new tag without this commit |
| 53 | Bug fix. The callback bridge worker doubles its sleep up to 1 s while its request queue stays empty, and goes back to the poll interval when a request arrives. Before, it listed the queue every 100 ms for the whole run, which on an SSH target is 10 remote commands a second per idle agent (MAC-2368, MAC-2383). Owner's word: yes (owner, 2026-12-22, MAC-2383) | [#22048](https://github.com/paperclipai/paperclip/issues/22048), same SSH login load | `sandbox-callback-bridge.test.ts` "polls an empty queue less and less often, and stops without waiting out the idle sleep" passes on the new tag without this commit |
| 54 | Bug fix. A due task monitor wakes the agent on its chat while the chat waits for the person (`conversationState` "waiting"). Before, the wake guard for waiting chats did not count a monitor as a reason to wake, so the monitor was skipped on every tick without a receipt, retried every two hours for ever, showed as overdue, and "Check now" failed with "Monitor check failed" (MAC-2460). Owner's word: yes (owner, 2026-12-22, MAC-2460) | [#26799](https://github.com/paperclipai/paperclip/issues/26799), filed upstream 2026-12-22. Upstream fixed it on master in [#27736](https://github.com/paperclipai/paperclip/pull/27736) (`15e1ba385`, 2026-12-28) (MAC-3645) | The new tag contains upstream commit `15e1ba385` (#27736) |
| 55 | Bug fix. Each `codex_local` run on an SSH host with host auth uses its own `CODEX_HOME`: the uploaded asset directory with the run's `config.toml` and skills. Every other entry of the native Codex home (`auth.json`, sessions, state) and every native skill is linked in, and new entries move back to the native home at cleanup. Before, all runs installed into the shared `~/.codex`; overlapping runs failed with "Codex configuration changed; retry this task" or replaced each other's config and skills, and the adapter dropped the shell error (MAC-1944, MAC-2506). Errors from the remote install now carry the shell's stderr. Owner's word: yes (owner, 2026-12-22, MAC-1944) | [#26827](https://github.com/paperclipai/paperclip/issues/26827), filed upstream 2026-12-22 | `execute.ssh-host-auth.test.ts` "gives overlapping runs on one host their own configuration and skills" passes on the new tag without this commit |
| 56 | Bug fix. Agent keys cannot save a host-run workspace command in `metadata.runtimeConfig`. `collectProjectWorkspaceCommandPaths` now also checks `metadata.runtimeConfig.workspaceRuntime`, so workspace create, workspace update and project create with a workspace return 403. Before, the check read only top-level `runtimeConfig`, the service saved `metadata` as sent, and startup recovery ran its services on the host. Found by the Superagent review on #25771 (MAC-1735, MAC-2714). Owner's word: yes (owner, 2026-12-24, MAC-2714) | [#27116](https://github.com/paperclipai/paperclip/pull/27116), opened upstream 2026-12-24 | `workspace-runtime-routes-authz.test.ts` "rejects agent callers that smuggle project workspace service commands through metadata.runtimeConfig" passes on the new tag without this commit |
| 57 | Bug fix. Every test file in adapter-utils and the adapter packages runs with a temporary `HOME` and `USERPROFILE`, and with tool home variables (`CODEX_HOME`, `CLAUDE_CONFIG_DIR`, `XDG_CONFIG_HOME` and others) cleared, through one vitest setup file, `packages/adapter-utils/vitest.isolated-home.ts`. Before, `cursor-local` `execute-cancel-retry.test.ts` and `pi-local` `execute.bootstrap.test.ts` still ran a real `execute()` against the real home after row 21. Any new adapter test could do the same and remove the device skills in `~/.claude/skills` (MAC-1713, MAC-2227). Owner's word: yes (owner, 2026-12-28, MAC-1713) | [#27673](https://github.com/paperclipai/paperclip/issues/27673), filed upstream 2026-12-28. Fix in [#27674](https://github.com/paperclipai/paperclip/pull/27674) | `vitest-isolated-home.test.ts` "runs each test file with a temporary HOME and no tool home overrides" passes on the new tag without this commit |
| 58 | Bug fix. A Claude safeguard refusal ("safeguards flagged this session", `stop_reason: "refusal"`) is recorded as `claude_refusal` with family `model_refusal`, and recovery never retries it. Before, the transient detector scanned the whole stdout, matched `rateLimitType` in the CLI's `rate_limit_event` telemetry line that every run writes, and won over the refusal check. So each refused run was filed as `claude_transient_upstream` and run again, refusing the same way each time (MAC-3601, MAC-3602). The transient detector now treats a refusal as deterministic, like max-turns, and `claude_refusal` joins the non-retryable continuation codes. Added alone under 55 live patches (MAC-3491) | [#23040](https://github.com/paperclipai/paperclip/issues/23040) | Upstream records a refusal as `claude_refusal` and does not retry it: the "a Claude refusal" tests in `execute.auth-classification.test.ts` and `disposition-repair.test.ts` pass on the new tag without this commit |
| 59 | Bug fix. A `claude_local` run whose session used no Claude model is recorded with provider and biller `unknown`, not Anthropic. Claude Code can point at an Anthropic-compatible gateway that serves other models; the adapter recorded the right model (from `modelUsage`) but hard-coded the provider, so a `gpt-6.2-sol` run showed as Anthropic in the cost views (MAC-3621, MAC-3666). The adapter entry now relabels every usage checkpoint and the result, on both the CLI and ACP lanes, when no reported model is a Claude id or family alias. Claude runs, and runs that also used a Claude model, keep their label. A run labelled `unknown` no longer counts against the Anthropic subscription, because subscription attribution needs the provider to match. A run on an OpenRouter free model (any `<vendor>/<model>:free` ID, e.g. `z-ai/glm-5.3:free`) is recorded as OpenRouter, `metered_api`, at a reported cost of $0 with its real tokens: Claude Code does not know the model and reports a guessed price, which is dropped. An ID without the suffix or the vendor stays `unknown` (MAC-3904). Added alone under 55 live patches (MAC-3491) | [#17805](https://github.com/paperclipai/paperclip/issues/17805) (existing issue, same bug through a z.ai gateway); fix in PR [#27783](https://github.com/paperclipai/paperclip/pull/27783), opened 2026-12-29 | Upstream does not record Anthropic for a non-Claude session: `execute.served-provider.test.ts` passes on the new tag without this commit |
| 60 | Carried feature. A budget can count API-equivalent spend instead of billed spend: `metric: "api_equivalent_cents"` on a project, agent or company policy, with any window including `rolling_7d`. It counts the figure row 40 shows on the Costs page, so plan-billed runs stored at $0 use up the budget, and the 80% warning and the hard stop at 100% work as for billed spend. A Codex run reports no price and is stored `unpriced`; its tokens are priced from the list-price table, so it no longer counts as unpriced usage. OpenRouter free models (`<vendor>/<model>:free`) are priced at $0, so a run on one that loses its final receipt does not stop a budget (MAC-3904). Only tokens on a model with no list price and no older listed version in its family (row 40), and usage-less events of unknown billing, count as unpriced. The metric has no reservations: a run in flight counts once its usage is recorded. Billed-spend budgets do not change (MAC-3759). Owner's word on 2026-12-29 (MAC-3731, one-off exception to the maintenance-only rule) | None yet. Builds on row 40 (#22745, #25518); an upstream PR can stack on #25518 once the owner approves it | Upstream ships an equal budget metric: `server/src/__tests__/budget-api-equivalent.test.ts` passes on the tag without our commit |
| 61 | Carried feature. A fresh `claude_local` session reads the fixed wake-prompt text from its cached system prompt, not from the wake prompt. The adapter appends one "standing notes" block (`renderStandingWakeGuidance` in `packages/adapter-utils/src/standing-wake-guidance.ts`) to the prompt bundle, and on a fresh attempt removes those exact lines from the prompt: the fast-response receipt note, the fixed lines of the wake payload, continuation and evidence sections, the harness checkout note, and the fixed task-context lines. Lines with per-run values and the headers that label per-run data stay. Lines inside fenced text are never removed. A resumed session keeps the full prompt, since it may predate the block. If upstream rewords a line, it stays in the prompt, and `standing-wake-guidance-drift.test.ts` fails. About 650 tokens a run move from cache write to cache read, about 0.29M weighted tokens a day (offline count; MAC-3707 lever 1, MAC-3722). Owner's word on 2026-12-29 (MAC-3707) | No upstream PR yet: the maintenance-only interim (owner, 2026-12-29, MAC-3707) holds new upstream PRs for carried features. Open one when that lifts | Upstream carries the fixed wake text in the Claude system prompt: `claude-local-execute.test.ts` "carries the fixed wake text in the system prompt…" passes on the new tag without this commit |
| 62 | Carried feature. A usage guard holds new runs while combined usage is high. Before a queued run starts, the scheduler reads one usage figure (five-hour and weekly percentages) from an instance-configured endpoint. A run waits while either window is at or above its lane's line: background runs (tasks created by a routine and their sub-tasks, and timer runs with no task) from 80%, other agent runs from 90%. Runs from the owner (a comment, chat message, answered card, Run or Retry) never wait, and running runs are never stopped. A held run stays queued with a usage wake hold, shows "Waiting on usage" with its expected start, and is checked again every 5 minutes, starting once usage drops under the line, at the latest at the window's reset. If the endpoint cannot be read, or its data is over 10 minutes old, runs start and a warning is logged. A run that still hits a provider limit uses the existing provider-limit wait. Off by default; settings `usageGuard.enabled`, `usageGuard.endpointUrl`, `usageGuard.backgroundPct` and `usageGuard.agentPct` on the instance General settings (MAC-3765). Owner's word on 2026-12-30 (MAC-3731, second one-off exception to the maintenance-only rule) | None yet | Upstream ships an equal launch guard: `server/src/__tests__/heartbeat-usage-guard.test.ts` passes on the tag without our commit |
| 63 | Bug fix. A legacy run that ends without its final usage receipt is settled once the closure bound passes (`ACCOUNTING_CLOSURE_TIMEOUT_MS`, 10 minutes after it finished), the same as a native run: its known usage is recorded and flagged `accountingClosureTimedOut`. Before, the bound applied only to native runs, and the legacy process receipt never covers a cancelled run, a run with no recorded process or a remote one, so these runs kept `cost_accounting_pending` forever. 395 runs between 8 and 29 Dec were stuck this way (MAC-3813, MAC-3819); they settle on the first reconciler pass after deploy. A late receipt still reconciles through the late-receipt path. The commit is the change of upstream PR #23593. Added alone under 55 live patches (MAC-3491) | [#23540](https://github.com/paperclipai/paperclip/issues/23540) (existing issue); fix in PR [#23593](https://github.com/paperclipai/paperclip/pull/23593) (not ours) | Upstream settles a legacy run past the closure bound: `run-cost-accounting.test.ts` "settles a legacy run past the closure bound when its final usage receipt never arrived" passes on the new tag without this commit |
| 64 | Bug fix. A person's answer to a `request_confirmation` card on a dependency-blocked task wakes the assignee for a bounded turn, like a human comment does. Before, the dependency gate checked the answer with `isVerifiedDependencyInteractionResponse`, which needed `mutation: "interaction"` in the run context; upstream puts that marker there only for `ask_user_questions` (#19787). So with a run active the promoted answer run was cancelled with `issue_dependencies_blocked`, and with no run active the wake was skipped (MAC-3779, real case MAC-3731). The verifier now reads the card id without that marker; the stored row (same issue, card by this agent, resolved by a user, same status) stays the proof. The run context does not change. Added alone under 55 live patches (MAC-3491) | [#28062](https://github.com/paperclipai/paperclip/issues/28062), filed 2026-12-30 | Upstream lets a confirmation answer through the dependency gate: the `heartbeat-dependency-scheduling.test.ts` case "wakes the assignee for a card answered on a dependency-blocked task" passes on the new tag without this commit |
| 65 | Bug fix. An agent with a working `agents:configure_host_commands` grant (row 45; in practice only the Chief of Staff) can manage every routine in the company, in any run: `PATCH /api/routines/:id`, its triggers and manual runs. Before, an agent could edit another agent's routine only in a run its responsible person directed, so edits in runs a routine, a monitor, another agent or a question-card answer woke got a 403 (MAC-3732, MAC-3739). The grant already lets that agent reconfigure every agent, so this adds no new authority. Responsibility changes stay people-only. Owner asked for it on MAC-3732. | [#4264](https://github.com/paperclipai/paperclip/issues/4264) (existing issue; our case added 2026-12-29, [comment](https://github.com/paperclipai/paperclip/issues/4264#issuecomment-8199787073)) | Upstream lets an agent with company-wide authority manage another agent's routine in a run no person directed. If row 45 is dropped first, rework this patch onto the grant that replaces it |
| 66 | Carried feature. With the Areas & Responsibilities dashboard (experimental) on, the Coordinator sidebar's More menu keeps the classic dashboard (`/dashboard`) as "Usage" instead of dropping it, so it has a link and can be pinned. With the setting off, nothing changes. The owner uses it for usage statistics. Owner's word on 2026-12-30 (MAC-3731, MAC-3783), a one-off exception to the maintenance-only freeze | No upstream issue or PR yet: to be offered upstream later, when the owner says so | Upstream shows the classic dashboard in More when Responsibilities is home. Check by hand: on the new tag without this commit, turn on the experimental setting and open More; our test imports a name only this patch adds |

Carried features (rows 2, 3, 5, 6, 15, 17, 18, 25, 26, 28, 31, 35, 38, 39, 40, 45, 48, 60 and 61) each get an upstream PR. The owner's
word on the carried feature also approves its upstream PR (owner, 2026-12-10,
MAC-490). Their `Upstream:` link changes to that PR when it is open.

Planned at the next rebase (owner, 2026-12-09, MAC-357):

- Rows 2, 6, 38 and 41 become one "bridge allowlist additions" commit (rows
  38 and 41 added 2026-12-16, MAC-186, MAC-1708).
- Row 12's commit gets its `Upstream:` and `Remove when:` trailers, and its
  empty-state text change on the Installed plugins tab comes out. That change
  is not a bug fix.

That rebase rewrites `rob/patches` anyway, so the open patch PRs rebase once,
not twice.

### Removal checks for the release track

```release-track
[
  {
    "row": 1,
    "subjects": [
      "fix(inbox): list open questions on tasks the person is responsible for"
    ],
    "check": {
      "kind": "test",
      "files": [
        "server/src/__tests__/inbox-mine-candidates.test.ts"
      ],
      "name": "lists an agent-created task with an open question for the person responsible for it"
    }
  },
  {
    "row": 2,
    "subjects": [
      "Allow agent runs to read and save instruction files through the bridge"
    ],
    "check": {
      "kind": "test",
      "files": [
        "packages/adapter-utils/src/sandbox-callback-bridge.test.ts"
      ],
      "name": "permits the documented heartbeat surface and denies unrelated routes"
    }
  },
  {
    "row": 3,
    "subjects": [
      "Let authorized agents cancel heartbeat runs through the bridge"
    ],
    "check": {
      "kind": "manual",
      "note": "upstream lets an agent with tasks:manage_active_checkouts cancel a run through the bridge"
    }
  },
  {
    "row": 4,
    "subjects": [
      "Stop the remote process group when an SSH agent run is stopped",
      "test(claude-local): upstream cleanup cases expect patch 4's clean exit (MAC-1039)"
    ],
    "check": {
      "kind": "manual",
      "note": "needs a real SSH host; checked at the weekly fork check"
    }
  },
  {
    "row": 5,
    "subjects": [
      "Let an agent with an explicit grant install plugins"
    ],
    "check": {
      "kind": "manual",
      "note": "upstream lets an agent with an explicit grant install a plugin through the bridge"
    }
  },
  {
    "row": 6,
    "subjects": [
      "Let agent runs create a company skill through the bridge"
    ],
    "check": {
      "kind": "test",
      "files": [
        "packages/adapter-utils/src/sandbox-callback-bridge.test.ts"
      ],
      "name": "permits the documented heartbeat surface and denies unrelated routes"
    }
  },
  {
    "row": 7,
    "subjects": [
      "Fail only the SSH transfer when ssh drops its stdin, not the server (#5)"
    ],
    "check": {
      "kind": "test",
      "files": [
        "packages/adapter-utils/src/ssh-stdin-epipe.test.ts"
      ]
    }
  },
  {
    "row": 8,
    "subjects": [
      "Skip build output when syncing an SSH workspace to and from the host"
    ],
    "check": {
      "kind": "test",
      "files": [
        "packages/adapter-utils/src/ssh-fixture.test.ts"
      ],
      "name": "keeps build output and Git-ignored paths out of SSH sync in both directions, at any depth"
    }
  },
  {
    "row": 10,
    "subjects": [
      "Release a dead SSH run's lease from the pending_cleanup sweep"
    ],
    "check": {
      "kind": "test",
      "files": [
        "server/src/__tests__/environment-run-lease-ownership.test.ts"
      ],
      "name": "releases a stopped SSH run's lease while other runs use the same remote folder"
    }
  },
  {
    "row": 11,
    "subjects": [
      "Stop the SSH bridge helper once its host is gone"
    ],
    "check": {
      "kind": "manual",
      "note": "needs a SIGKILLed host; checked at the weekly fork check"
    }
  },
  {
    "row": 12,
    "subjects": [
      "Load minified plugin UI modules and show load errors in the outlet"
    ],
    "check": {
      "kind": "test",
      "files": [
        "ui/src/plugins/slots-rewrite.test.ts"
      ],
      "name": "rewrites the bare imports of a minified bundle"
    }
  },
  {
    "row": 13,
    "subjects": [
      "Let the SSH queue bridge carry uploads over 580 KB"
    ],
    "check": {
      "kind": "test",
      "files": [
        "packages/adapter-utils/src/ssh-fixture.test.ts"
      ],
      "name": "forwards attachment uploads across the SSH queue size boundary and recovers after rejection"
    }
  },
  {
    "row": 14,
    "subjects": [
      "Move a review task to in progress when a comment or reassignment wakes its agent"
    ],
    "check": {
      "kind": "test",
      "files": [
        "server/src/__tests__/heartbeat-auto-checkout.test.ts"
      ],
      "name": "claims a review issue when a"
    }
  },
  {
    "row": 15,
    "subjects": [
      "Let agent runs fall back to other environments when the default one is off"
    ],
    "check": {
      "kind": "test",
      "files": [
        "server/src/services/heartbeat/environment-overflow.test.ts"
      ]
    }
  },
  {
    "row": 16,
    "subjects": [
      "Refuse an agent's move to done when its closing comment asks the user"
    ],
    "check": {
      "kind": "test",
      "files": [
        "server/src/__tests__/issue-execution-policy-routes.test.ts"
      ],
      "name": "agent closes an issue as done with an ask for the user"
    }
  },
  {
    "row": 17,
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
  },
  {
    "row": 18,
    "subjects": [
      "Slim the Paperclip skill: move less common workflows to references/extended.md",
      "fix(ci): narrow skill description to string before length checks (#117)"
    ],
    "check": {
      "kind": "test",
      "files": [
        "server/src/__tests__/paperclip-skill-utils.test.ts"
      ],
      "name": "keeps SKILL.md small and points to every section moved to references/extended.md"
    }
  },
  {
    "row": 20,
    "subjects": [
      "fix(skills): bundled skills move to new shipped files"
    ],
    "check": {
      "kind": "test",
      "files": [
        "server/src/__tests__/company-skills-service.test.ts"
      ],
      "name": "publishes shipped files the company never had as the new head, once"
    }
  },
  {
    "row": 21,
    "subjects": [
      "Keep device skills linked from ~/.agents/skills when adapters sync skills"
    ],
    "check": {
      "kind": "test",
      "files": [
        "server/src/__tests__/paperclip-skill-utils.test.ts"
      ],
      "name": "keeps device skills that npx skills links into ~/.agents/skills"
    }
  },
  {
    "row": 22,
    "subjects": [
      "fix(recovery): record a suppressed disposition repair as never started"
    ],
    "check": {
      "kind": "test",
      "files": [
        "server/src/__tests__/heartbeat-disposition-repair-suppression.test.ts"
      ],
      "name": "cancels the repair with a never-started receipt, without calling the adapter or holding the task"
    }
  },
  {
    "row": 23,
    "subjects": [
      "Count a person's stop after a hand-off; stop the refusal backoff reset"
    ],
    "check": {
      "kind": "test",
      "files": [
        "server/src/__tests__/assigned-work-invariant.test.ts"
      ],
      "name": "a run a person stopped still counts as their stop after the task moves to another agent"
    }
  },
  {
    "row": 25,
    "subjects": [
      "Show each comment and summary body once in the wake prompt",
      "fix(ci): render a wake continuation that has no messages array (#45)"
    ],
    "check": {
      "kind": "test",
      "files": [
        "packages/adapter-utils/src/prompt-once.test.ts"
      ],
      "name": "shows each comment, summary and answer once and keeps every ID"
    }
  },
  {
    "row": 26,
    "subjects": [
      "Leave the Fresh session handoff block out of wake prompts by default"
    ],
    "check": {
      "kind": "test",
      "files": [
        "server/src/__tests__/fresh-session-handoff-setting.test.ts"
      ],
      "name": "leaves the handoff block out of a fresh wake prompt by default"
    }
  },
  {
    "row": 27,
    "subjects": [
      "Count a cancelled workspace retry of any adapter as never started"
    ],
    "check": {
      "kind": "test",
      "files": [
        "server/src/services/explicit-native-continuation.test.ts"
      ],
      "name": "admits a fresh direction after a cancelled workspace retry of a claude_local run"
    }
  },
  {
    "row": 28,
    "subjects": [
      "Hold background and comment wakes for a few minutes before a run starts",
      "fix(ci): start e2e wakes at once and pin the new instance setting files (#48)"
    ],
    "check": {
      "kind": "test",
      "files": [
        "server/src/__tests__/heartbeat-wake-hold.test.ts"
      ]
    }
  },
  {
    "row": 30,
    "subjects": [
      "Keep a long workspace wait from stranding its queued run"
    ],
    "check": {
      "kind": "test",
      "files": [
        "server/src/__tests__/run-authority-read-projections.test.ts"
      ],
      "name": "clears a run that waited for a free slot through more retries than the ancestry limit|clears a continuation after more automatic continuations in a row than the ancestry limit"
    }
  },
  {
    "row": 31,
    "subjects": [
      "Install local plugin folders at boot from PAPERCLIP_LOCAL_PLUGIN_AUTOINSTALL"
    ],
    "check": {
      "kind": "test",
      "files": [
        "server/src/__tests__/local-plugin-autoinstall.test.ts"
      ]
    }
  },
  {
    "row": 33,
    "subjects": [
      "Refuse an agent's move to blocked when nothing will end the wait"
    ],
    "check": {
      "kind": "test",
      "files": [
        "server/src/__tests__/issue-execution-policy-routes.test.ts"
      ],
      "name": "rejects a move whose only wait path is a self-owned unblock note"
    }
  },
  {
    "row": 34,
    "subjects": [
      "fix(ci): wait for all workspace postinstall hooks before failing replay"
    ],
    "check": {
      "kind": "ancestor",
      "commit": "946d44bce7"
    }
  },
  {
    "row": 35,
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
  },
  {
    "row": 36,
    "subjects": [
      "test(chat): wait for each GitHub recovery batch, not 1 s per poll"
    ],
    "check": {
      "kind": "manual",
      "note": "upstream merges a fix for the flaky GitHub recovery test (#24055 or another); a test check cannot tell: our test file is the fix, so it passes on any tag"
    }
  },
  {
    "row": 37,
    "subjects": [
      "Copy the full comment thread with Copy as markdown"
    ],
    "check": {
      "kind": "manual",
      "note": "upstream Copy as markdown includes comments (#24202); a test check cannot tell: our test imports our own helper, which a clean tag does not have"
    }
  },
  {
    "row": 38,
    "subjects": [
      "Let agent runs add a workspace to a project through the bridge"
    ],
    "check": {
      "kind": "test",
      "files": [
        "packages/adapter-utils/src/sandbox-callback-bridge.test.ts"
      ],
      "name": "permits the documented heartbeat surface and denies unrelated routes"
    }
  },
  {
    "row": 39,
    "subjects": [
      "Show the Connection tools block in wake prompts only when a task needs it"
    ],
    "check": {
      "kind": "manual",
      "note": "upstream leaves the connection block out of an ordinary wake prompt; a test check cannot tell: our test imports our own helper, which a clean tag does not have"
    }
  },
  {
    "row": 40,
    "subjects": [
      "feat(costs): show the API-equivalent cost of subscription usage",
      "feat(costs): show the API-equivalent cost per project and per task"
    ],
    "check": {
      "kind": "test",
      "files": [
        "server/src/__tests__/api-equivalent-costs.test.ts",
        "ui/src/lib/cost-ranking.test.ts",
        "ui/src/components/ApiEquivalentTopPanel.test.tsx"
      ]
    }
  },
  {
    "row": 41,
    "subjects": [
      "Let agent runs read agent commentary through the bridge"
    ],
    "check": {
      "kind": "test",
      "files": [
        "packages/adapter-utils/src/sandbox-callback-bridge.test.ts"
      ],
      "name": "permits the documented heartbeat surface and denies unrelated routes"
    }
  },
  {
    "row": 43,
    "subjects": [
      "Hold provider limits per harness on the host's own sign-in"
    ],
    "check": {
      "kind": "test",
      "files": [
        "server/src/__tests__/provider-limit-harness.test.ts"
      ]
    }
  },
  {
    "row": 45,
    "subjects": [
      "Let an agent with an explicit grant configure any agent's host settings"
    ],
    "check": {
      "kind": "manual",
      "note": "upstream lets an agent with an explicit grant PATCH another agent's extraArgs and save a company skill file through the bridge, and a board user save tasks:retry for an agent with the bridge admitting POST /api/issues/:id/retry"
    }
  },
  {
    "row": 46,
    "subjects": [
      "Let an agent key switch an agent between claude_local and codex_local"
    ],
    "check": {
      "kind": "test",
      "files": [
        "server/src/__tests__/agent-permissions-routes.test.ts",
        "server/src/__tests__/redaction.test.ts"
      ],
      "name": "claude_local and codex_local switches by an agent key (MAC-1754)"
    }
  },
  {
    "row": 47,
    "subjects": [
      "Use the remote Codex login for SSH host authentication"
    ],
    "check": {
      "kind": "test",
      "files": [
        "server/src/__tests__/heartbeat-project-env.test.ts"
      ],
      "name": "defers Codex credential checks to the ssh target when it can supply its own login"
    }
  },
  {
    "row": 48,
    "subjects": [
      "Move the Claude skill listing into the cached system prompt"
    ],
    "check": {
      "kind": "manual",
      "note": "upstream puts Claude Code's skill listing in the system prompt; checked at the weekly fork check"
    }
  },
  {
    "row": 49,
    "subjects": [
      "test(runner-e2e): give the native Stop acknowledgement test a real deadline"
    ],
    "check": {
      "kind": "manual",
      "note": "upstream's test no longer passes a 1 ms deadline, or awaitJourneyCondition checks once before the deadline; a test check cannot tell: the test passes most of the time with 1 ms"
    }
  },
  {
    "row": 50,
    "subjects": [
      "test(e2e): dismiss the live announcement in mobile-card-scroll"
    ],
    "check": {
      "kind": "manual",
      "note": "upstream merges a fix for #26594 (the test handles the announcement, or e2e stops loading the live feed); a test check cannot tell: our test file is the fix, so it passes on any tag"
    }
  },
  {
    "row": 51,
    "subjects": [
      "Do not start the process of a run stopped during adapter preparation"
    ],
    "check": {
      "kind": "manual",
      "note": "upstream stops runChildProcess from spawning for a run cancelled during preparation (#15154); our test imports names only this patch adds, so check by hand at the weekly fork check"
    }
  },
  {
    "row": 52,
    "subjects": [
      "Share one SSH connection per host for short SSH commands"
    ],
    "check": {
      "kind": "manual",
      "note": "upstream runSshCommand reuses one SSH connection (#22048): ten sequential calls open at most one sshd connection; our ssh-fixture test skips without sshd and would pass on any tag, so check by hand at the weekly fork check"
    }
  },
  {
    "row": 53,
    "subjects": [
      "Poll an idle callback bridge queue less often"
    ],
    "check": {
      "kind": "test",
      "files": [
        "packages/adapter-utils/src/sandbox-callback-bridge.test.ts"
      ],
      "name": "polls an empty queue less and less often, and stops without waiting out the idle sleep"
    }
  },
  {
    "row": 54,
    "subjects": [
      "Let a due monitor wake the agent on a chat that waits for the person"
    ],
    "check": {
      "kind": "ancestor",
      "commit": "15e1ba385"
    }
  },
  {
    "row": 55,
    "subjects": [
      "Give each Codex SSH host-auth run its own CODEX_HOME"
    ],
    "check": {
      "kind": "test",
      "files": [
        "packages/adapters/codex-local/src/server/execute.ssh-host-auth.test.ts"
      ],
      "name": "gives overlapping runs on one host their own configuration and skills"
    }
  },
  {
    "row": 56,
    "subjects": [
      "Reject agent host commands sent in workspace metadata.runtimeConfig"
    ],
    "check": {
      "kind": "test",
      "files": [
        "server/src/__tests__/workspace-runtime-routes-authz.test.ts"
      ],
      "name": "rejects agent callers that smuggle project workspace service commands through metadata.runtimeConfig"
    }
  },
  {
    "row": 57,
    "subjects": [
      "Give every adapter test file a temporary HOME"
    ],
    "check": {
      "kind": "test",
      "files": [
        "packages/adapter-utils/src/vitest-isolated-home.test.ts"
      ],
      "name": "runs each test file with a temporary HOME and no tool home overrides"
    }
  },
  {
    "row": 58,
    "subjects": [
      "fix(claude-local): never retry a Claude refusal"
    ],
    "check": {
      "kind": "test",
      "files": [
        "packages/adapters/claude-local/src/server/execute.auth-classification.test.ts",
        "server/src/__tests__/disposition-repair.test.ts"
      ],
      "name": "a Claude refusal"
    }
  },
  {
    "row": 59,
    "subjects": [
      "fix(claude-local): record provider unknown for runs on non-Claude models"
    ],
    "check": {
      "kind": "test",
      "files": [
        "packages/adapters/claude-local/src/server/execute.served-provider.test.ts"
      ],
      "name": "claude_local provider for the model that served the run"
    }
  },
  {
    "row": 60,
    "subjects": [
      "feat(budgets): let budgets count API-equivalent spend"
    ],
    "check": {
      "kind": "test",
      "files": [
        "server/src/__tests__/budget-api-equivalent.test.ts"
      ]
    }
  },
  {
    "row": 61,
    "subjects": [
      "feat(claude-local): carry the fixed wake-prompt text in the cached system prompt"
    ],
    "check": {
      "kind": "test",
      "files": [
        "server/src/__tests__/claude-local-execute.test.ts"
      ],
      "name": "carries the fixed wake text in the system prompt"
    }
  },
  {
    "row": 62,
    "subjects": [
      "feat(heartbeat): hold new runs while usage is high"
    ],
    "check": {
      "kind": "test",
      "files": [
        "server/src/__tests__/heartbeat-usage-guard.test.ts"
      ]
    }
  },
  {
    "row": 63,
    "subjects": [
      "fix(costs): settle legacy runs whose final usage receipt never arrives"
    ],
    "check": {
      "kind": "test",
      "files": [
        "server/src/services/run-cost-accounting.test.ts"
      ],
      "name": "settles a legacy run past the closure bound when its final usage receipt never arrived"
    }
  },
  {
    "row": 64,
    "subjects": [
      "fix(heartbeat): wake the assignee for a card answer on a dependency-blocked task"
    ],
    "check": {
      "kind": "test",
      "files": [
        "server/src/__tests__/heartbeat-dependency-scheduling.test.ts"
      ],
      "name": "wakes the assignee for a card answered on a dependency-blocked task"
    }
  },
  {
    "row": 65,
    "subjects": [
      "fix(routines): let an agent with the host-command grant manage every routine"
    ],
    "check": {
      "kind": "manual",
      "note": "upstream lets an agent with company-wide authority manage another agent's routine in a run no person directed (#4264)"
    }
  },
  {
    "row": 66,
    "subjects": [
      "feat(ui): show the classic dashboard as Usage in More when Responsibilities is home"
    ],
    "check": {
      "kind": "manual",
      "note": "upstream keeps the classic dashboard in More when the Responsibilities dashboard is home; our test imports coordinatorMoreDestinations, which only this patch adds, so check by hand at the weekly fork check"
    }
  }
]
```

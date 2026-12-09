# Local patches on this fork

This fork runs Paperclip on our own server. Branch `master` mirrors upstream
`paperclipai/paperclip` and carries nothing of ours. Branch `rob/patches` is an
upstream stable release tag with our patches on top, one commit per patch.

## Rules

- A patch goes in only when the bug is reported upstream and has gone about a
  week without a fix. The owner can waive the week for one named patch.
- Each patch is one commit. Its message has two trailers:
  - `Upstream:` the upstream issue or PR.
  - `Remove when:` the exact condition that lets us drop it.
- Nothing from this fork goes upstream without the owner's word on that exact
  item.
- Cap: at most 10 live patches. A live patch is a commit on `rob/patches`
  above its upstream stable tag that has a `Remove when:` line. Docs commits to
  this ledger do not count. Backports do not count (owner, 2026-12-09, MAC-357):
  a backport is a cherry-pick of a fix that upstream has already merged. Its
  commit has a `Backport-of:` trailer with the upstream PR, and its
  `Remove when:` is the first upstream stable tag that contains that PR.
  Count the live patches with:
  `git log --format=%B --invert-grep --grep='^Backport-of:' <tag>..rob/patches | grep -c '^Remove when:'`
  While the count is at 10, a new patch goes in only when an old one comes out.
  The owner can change the cap.
- Patches that make the same kind of change for the same reason share one
  commit, for example routes added to the bridge allowlist. Its `Remove when:`
  lists each part. When upstream fixes one part, edit the commit to take that
  part out. Drop the commit when no part is left.
- The Open-Source Maintainer counts the live patches each week. If the count is
  over 10, no new patch goes in until enough are dropped to bring it back to 10.

## Following upstream

- On each new upstream stable tag (not canaries), rebase `rob/patches` onto it.
  Rebase, not merge, so the patches stay a short list that is easy to read and
  to drop: `git log <tag>..rob/patches`.
- Before the rebase, check each patch's `Remove when:` condition. Drop the
  patches whose condition is met.
- The Open-Source Maintainer agent does the rebase and resolves conflicts. If a
  conflict changes what a patch does, the owner decides.
- Each rebase that ships is tagged `v<upstream version>-rob.<n>`, for example
  `v2026.1207.0-rob.1`.

## Current patches

| # | Patch | Upstream | Remove when |
|---|-------|----------|-------------|
| 1 | Inbox lists open questions on tasks you are responsible for, and task navigation counts them as unread (MAC-92, MAC-244) | Not reported yet; filing waits on the owner's word | Upstream Mine inbox lists an open-recipient pending request to the task's responsible person: `inbox-mine-candidates.test.ts` "lists an agent-created task with an open question…" passes on the new tag without this commit |
| 2 | Agent runs can read and save instruction files through the bridge (MAC-94). Owner waived the week on 2026-12-08 (MAC-111) | Listed under "Related problems" in [#24230](https://github.com/paperclipai/paperclip/issues/24230) | Upstream bridge allowlist has GET/PUT `/api/agents/:id/instructions-bundle[/file]`: `sandbox-callback-bridge.test.ts` allows them on the new tag without this commit |
| 3 | Agents that manage a run's agent can cancel that run; in practice only Chief of Staff (MAC-111). Owner waived the week on 2026-12-08 | Listed under "Related problems" in [#24230](https://github.com/paperclipai/paperclip/issues/24230); upstream blocks this route on purpose | Upstream lets an agent with `tasks:manage_active_checkouts` cancel a run through the bridge (`POST /api/heartbeat-runs/:id/cancel`) |
| 4 | SSH runs: stopping a run also stops the remote agent's process group; a finished Claude run stopped by Paperclip's own cleanup counts as a success and is never labelled `claude_auth_required` (MAC-111); releasing an SSH lease kills what is left of the run on the host and records a verified stop, so Retry after a stopped SSH run starts a new run (MAC-157); pausing an agent asks the host again for a cancelled SSH run whose lease was released without that verified stop, so the pause finishes once the host confirms (MAC-203). Owner waived the week on 2026-12-08 | [#24230](https://github.com/paperclipai/paperclip/issues/24230) | Upstream stops the remote process group for SSH targets on terminal cleanup, timeout and cancel, no longer fails or auth-labels a successful Claude result stopped by its own cleanup, and records a verified stop for SSH leases so Retry after a stopped SSH run starts a new run and a pause after a cancelled SSH run finishes |
| 5 | Agents can install plugins when an instance admin turns on "Can install plugins" for them; off for every agent by default (MAC-134). Owner waived the week on 2026-12-08 | [#24238](https://github.com/paperclipai/paperclip/issues/24238) | Upstream lets an agent with an explicit grant install a plugin through the bridge (`POST /api/plugins/install`) |
| 6 | Agent runs can create a company skill through the bridge (MAC-89). The company skill policy still decides; agent edits stay refused | [#18941](https://github.com/paperclipai/paperclip/issues/18941), open since 2026-11-04 | Upstream bridge allowlist has `POST /api/companies/:id/skills`: `sandbox-callback-bridge.test.ts` allows it on the new tag without this commit |
| 7 | SSH workspace and archive uploads fail only that transfer when ssh drops its stdin (EPIPE), instead of crashing the server and every run in flight (MAC-400) | [#11943](https://github.com/paperclipai/paperclip/issues/11943), open since 2026-08-22 | Upstream `syncDirectoryToSsh` and the SSH archive upload handle an error on ssh's stdin: `ssh-stdin-epipe.test.ts` passes on the new tag without this commit |
| 8 | SSH runs: workspace sync to and from the host skips build output (Git-ignored paths, and `node_modules`, `vendor`, `dist`, `build`, `out`, `coverage`, `.next`, `.turbo`, `.cache`, `target`, `.devenv`, `.direnv` outside Git checkouts) at any depth, including clones inside a plain issue folder, so cargo `target/` dirs no longer fill the server disk (MAC-231). Owner waived the week on 2026-12-09 | [#24368](https://github.com/paperclipai/paperclip/issues/24368) | Upstream SSH workspace sync skips Git-ignored paths and heavy build dirs in both directions: `ssh-fixture.test.ts` "keeps build output and Git-ignored paths out of SSH sync…" passes on the new tag without this commit |
| 9 | Backport of upstream's own fix: the lease of a dead SSH run settles even while other leases name the same remote folder (MAC-373) | [#22548](https://github.com/paperclipai/paperclip/pull/22548), merged 2026-12-05 for [#22622](https://github.com/paperclipai/paperclip/issues/22622) (first reported as [#20861](https://github.com/paperclipai/paperclip/issues/20861) on 2026-11-11) | The new upstream stable tag contains `22bf6e53cd8b` (`git merge-base --is-ancestor 22bf6e53cd8b <tag>`); first expected in v2026.1209.0 |
| 10 | The pending_cleanup sweep releases the lease of a dead SSH run once the host confirms none of the run's processes remain, so a task blocked by "has not released its environment lease" can continue (MAC-373). Uses the verified stop from patch 4 | [#15676](https://github.com/paperclipai/paperclip/issues/15676), open since 2026-10-09 | The SSH driver upstream cleans up a pending_cleanup SSH lease: `environment-run-lease-ownership.test.ts` "releases a stopped SSH run's lease…" passes on the new tag without this commit. If patch 4 is dropped first, rebuild this one on upstream's verified SSH stop |
| 11 | SSH runs: the queue bridge helper holds a host lease. The host worker renews it every 10 s, and the helper exits when it is older than 120 s, so a Paperclip server that dies without a clean shutdown no longer leaves one `paperclip-bridge-server.mjs` per run alive on the host (MAC-357) | [#14704](https://github.com/paperclipai/paperclip/issues/14704), open since 2026-11-01 | Upstream stops or expires the queue bridge helper after the host dies without a clean shutdown: a helper whose host is SIGKILLed exits on its own on the new tag without this commit |
| 12 | Plugin UI slots load minified plugin bundles (`}from"react"`) and show an error when a module fails to load; the Installed plugins tab says nothing is installed in place of `No connectors match ""` (PR #2). Added to the ledger on 2026-12-09 (MAC-357); its commit gets the trailers at the next rebase | [#6023](https://github.com/paperclipai/paperclip/issues/6023), open since 2026-05-15 (bare-specifier part only; the empty-state text is not reported) | Upstream `rewriteBareSpecifiers` rewrites imports with no whitespace before the specifier: `slots-rewrite.test.ts` "rewrites the bare imports of a minified bundle" passes on the new tag without this commit |

Planned at the next rebase (owner, 2026-12-09, MAC-357): rows 2 and 6 become
one "bridge allowlist additions" commit, and row 12's commit gets its
`Upstream:` and `Remove when:` trailers. That rebase rewrites `rob/patches`
anyway, so the open patch PRs rebase once, not twice.

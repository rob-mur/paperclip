# Let an agent with an explicit grant configure any agent's host settings

Carried feature. Agent runs can update an agent through the bridge (`PATCH /api/agents/:id`). An agent that an instance admin gives "Can configure any agent, host commands included" (`agents:configure_host_commands`, flag `canConfigureAgentHostCommands`) can also change host-command settings (local adapter `extraArgs`, `command`, `agentCommand`, `acpAgentCommand`, `args`, `cwd`, `env`, workspaceStrategy commands and workspaceRuntime commands (MAC-4172), the legacy `cursor` adapter included; an agent without the grant gets a 403 for these, but may still save credential references such as `CURSOR_API_KEY`, MAC-4153) on any agent in its company. The same keys in a task's `assigneeAdapterOverrides.adapterConfig` need the same grant when an agent creates or updates a task, a child task or an accepted plan's children, because a run puts these overrides on top of the agent's own configuration; `model` stays free, and `workspaceRuntime` commands there are refused for every agent, as `workspaceStrategy` commands already were (MAC-4157). Instruction file settings and external-agent pairing and access settings in a task's overrides are refused for every agent too, as they are on an agent (MAC-4173). On that route the grant also stands in for `agents:configure`, and an agent needs it for any change, to the environment or the adapter, that moves an agent from a sandbox, plugin or SSH environment, a Cursor Cloud, Claude Managed or AgentCore runner, an external bridge (Dot, Grok Bot or Muse, including Dot with workspace access, whose workspace commands run only inside bubblewrap), or an adapter that starts no host process (`cursor_cloud`, `openclaw_gateway`, `headless`, `http`), onto the host (no environment and no instance default, or a `local` one), checked on the agent as it will be saved and before anything is saved, so a sandboxed run cannot leave its sandbox and a refused change leaves no secret behind. This check does not apply when `enableManagedSandboxOnly` or Kubernetes execution forces a sandbox, because then no agent runs on the host. Upstream's version also skips it on every Cloud instance; ours does not, because on this tag Cloud alone does not force a sandbox (MAC-4136). A runner-only change such as `{ runner: "paperclip" }` checks the grant too, so a grant holder can convert a legacy agent with a saved `cwd` (Greptile and Superagent on #26590, MAC-3394). Other changes need only `agents:configure` (MAC-3394). The same grant lets the agent save a company skill file through the bridge (`PATCH /api/companies/:id/skills/:id/files`) when the skill policy denies it by default. An explicit deny rule still wins. Same conditions as row 5: off by default, counts only while the user who saved it is an instance admin (on a Cloud-managed instance, read from Cloud's current owner authority), a company import never saves it, only a standard key can use it, only an unscoped grant counts, invite defaults drop it, the generic member-permission, agent permission-grant and plugin grant APIs refuse it, and saving other grants through them keeps it (MAC-3394), and a responsible user on the run must be an instance admin too. Other operator-only refusals stay (MAC-1782). An instance admin can also turn on "Can press Retry on tasks" for an agent (flag `canRetryTasks`): it saves upstream's `tasks:retry` grant unscoped, clearing any saved scope, with that admin as grantor, and the bridge admits `POST /api/issues/:id/retry`, so the agent's run presses Retry as that person, at most 3 times per task a day, never on chat tasks (MAC-1782). Owner's word on 2026-12-18 (MAC-1772)

## Upstream

[#26590](https://github.com/paperclipai/paperclip/pull/26590), opened 2026-12-21 (carried feature, owner approved with the feature, MAC-490, MAC-2187)

## Remove when

Upstream lets an agent with an explicit grant PATCH another agent's adapterConfig host-command keys (extraArgs) and save a company skill file through the bridge, and lets a board user save `tasks:retry` for an agent from the agent page with the bridge admitting `POST /api/issues/:id/retry`, and refuses an agent without that grant the same keys in a task's `assigneeAdapterOverrides`, and refuses it `workspaceRuntime` commands on an agent and instruction or external-agent settings on a task

## Removal check

```release-track
{
  "subjects": [
    "Let an agent with an explicit grant configure any agent's host settings"
  ],
  "check": {
    "kind": "manual",
    "note": "upstream lets an agent with an explicit grant PATCH another agent's extraArgs and save a company skill file through the bridge, and a board user save tasks:retry for an agent with the bridge admitting POST /api/issues/:id/retry, and refuses an agent without that grant the same keys in a task's assigneeAdapterOverrides, and refuses it workspaceRuntime commands on an agent and instruction or external-agent settings on a task"
  }
}
```

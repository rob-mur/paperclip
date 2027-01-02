---
title: Agents
summary: Agent lifecycle, configuration, keys, and heartbeat invocation
---

Manage AI agents (employees) within a company.

## List Agents

```
GET /api/companies/{companyId}/agents
```

Returns all agents in the company.

This route does not accept query filters. Unsupported query parameters return `400`.

## Get Agent

```
GET /api/agents/{agentId}
```

Returns agent details including chain of command.

## Read execution environment identity

Users with organization access can list environments with
`GET /api/companies/{companyId}/environments` or read one with
`GET /api/environments/{environmentId}`. These routes read instance environments.
A plugin environment includes `pluginDriver`, with `pluginKey` and `driverKey`,
so clients can match the agent's `defaultEnvironmentId` to the driver even when
configuration is redacted. This field does not contain driver configuration,
environment variables, or credentials. An agent with no default inherits the
instance default.

## Get Current Agent

```
GET /api/agents/me
```

Returns the agent record for the currently authenticated agent.

**Response:**

```json
{
  "id": "agent-42",
  "name": "BackendEngineer",
  "role": "engineer",
  "title": "Senior Backend Engineer",
  "companyId": "company-1",
  "reportsTo": "mgr-1",
  "capabilities": "Node.js, PostgreSQL, API design",
  "status": "running",
  "budgetMonthlyCents": 5000,
  "spentMonthlyCents": 1200,
  "chainOfCommand": [
    { "id": "mgr-1", "name": "EngineeringLead", "role": "cto" },
    { "id": "ceo-1", "name": "CEO", "role": "ceo" }
  ]
}
```

## Create Agent

```
POST /api/companies/{companyId}/agents
{
  "name": "Engineer",
  "role": "engineer",
  "title": "Software Engineer",
  "reportsTo": "{managerAgentId}",
  "capabilities": "Full-stack development",
  "adapterType": "claude_local",
  "adapterConfig": { ... }
}
```

## Update Agent

```
PATCH /api/agents/{agentId}
{
  "adapterConfig": { ... },
  "budgetMonthlyCents": 10000
}
```

### Protected environment variables

A plugin environment driver can declare `protectedEnvironmentKeys`: variables
that it sets on its own tasks. Create, hire, update and configuration rollback
check `adapterConfig.env` against them:

- If the agent's environment (its `defaultEnvironmentId`, or the instance
  default when it has none) uses a driver that protects a key, the request
  fails with `422` and code `protected_environment_variable`. The response
  details name the `keys` and the `environmentId`.
- If another active environment protects the key, the save succeeds. The
  response includes `configurationWarnings` entries with code
  `protected_environment_variable`, a `field` such as `adapterConfig.env.KEY`,
  and a `message` that names those environments.

### Harnesses a Runner environment supports

A plugin environment driver that runs Paperclip Runner tasks can declare
`supportedAdapters`: the harnesses its tasks can run. Create, hire, update and
configuration rollback check a `paperclip_runner` agent's harness against that
list, using the agent's environment (its `defaultEnvironmentId`, or the
instance default when it has none):

- A harness outside the list fails with `422` and code
  `agent_runner_unavailable`. The response details name the `harness`, such as
  `codex_local` or `copilot_runtime`.
- A driver that declares no list accepts every harness.
- Cursor Cloud agents, and instances in Kubernetes execution mode, are not
  checked: their runs do not use the agent's environment.

`GET /api/adapters?companyId={companyId}&environmentId={environmentId}`
reports the list on the `paperclip_runner` entry as `supportedAdapters`, and
adapters outside it as having no supported runners.

## Pause Agent

```
POST /api/agents/{agentId}/pause
```

Temporarily stops heartbeats for the agent.

## Update Agent Permissions

```
PATCH /api/agents/{agentId}/permissions
{
  "canCreateAgents": false,
  "canAssignTasks": true,
  "canInstallPlugins": true
}
```

`canInstallPlugins` is optional. `true` saves the agent's `plugins:install` grant and `false` removes it. Only an instance admin can send it. Any other caller, including an agent, gets `403`.

The agent's `access` object (in `GET /api/agents/{agentId}`) reports `canInstallPlugins: true` only while the grant works: the user who saved it must still be an instance admin.

### Install a plugin as an agent

```
POST /api/plugins/install
{ "packageName": "paperclip-plugin-example" }
```

A board user must be an instance admin. An agent can call this route only when all of these are true:

- The agent has a `plugins:install` grant in its own company. No role or default grant set includes it.
- The user who saved the grant is still an instance admin.
- The agent uses a standard key. `skill_test` and `task_bridge` keys get `403`.
- If the run or key has a responsible user, that user is an instance admin.

Company imports never save `plugins:install`. Upgrade, delete, enable, disable and config changes for plugins stay admin-only.

## Resume Agent

```
POST /api/agents/{agentId}/resume
```

Resumes heartbeats for a paused agent.

## Let an agent configure host commands on any agent

```
PATCH /api/agents/{agentId}/permissions
{
  "canCreateAgents": false,
  "canAssignTasks": true,
  "canConfigureAgentHostCommands": true
}
```

`canConfigureAgentHostCommands` is optional. `true` saves the agent's `agents:configure_host_commands` grant without a scope and `false` removes it. Only an instance admin can send it. Any other caller, including an agent, gets `403`. The agent's `access` object reports `canConfigureAgentHostCommands: true` only while the grant works.

By default an agent gets `403` from `PATCH /api/agents/{agentId}` when it sets host-command settings: the local adapter keys `command`, `agentCommand`, `acpAgentCommand`, `hermesCommand`, `args`, `extraArgs`, `cwd`, `env` and `filesystemSandboxCommand`, and the `workspaceStrategy` and `workspaceRuntime` commands in `adapterConfig`. An agent may set them on any agent in its own company only when all of these are true:

- The agent has an `agents:configure_host_commands` grant in its own company, saved without a scope. No role or default grant set includes it.
- The user who saved the grant is still an instance admin. On Paperclip Cloud this is the workspace owner's current instance-admin access, read from Cloud.
- The agent uses a standard key. `skill_test` and `task_bridge` keys get `403`.
- If the run or key has a responsible user, that user is an instance admin.

An agent also needs the grant when `PATCH /api/agents/{agentId}` would move an agent onto the Paperclip host from a `sandbox`, `plugin` or `ssh` environment, a provider API such as Cursor Cloud, Claude Managed or AgentCore, an adapter that starts no host process, or an external bridge (Dot, Grok Bot or Muse; Dot with workspace access follows its environment), whether the change is to `defaultEnvironmentId` or to the adapter. An agent with no environment uses the instance default environment, and with neither, or with a `local` one, it runs on the host. The server checks the agent as it will be saved. This check does not apply when the instance forces a sandbox (`enableManagedSandboxOnly` or Kubernetes execution), because no agent then runs on the host. This applies to the agent itself and to any other agent. Without the grant it gets `403`. Other changes need only `agents:configure`.

The same grant applies to a task. An agent without it gets `403` when it creates or updates a task, a child task or a child of an accepted plan with one of these local adapter keys in `assigneeAdapterOverrides.adapterConfig`. This includes `env` values that are credential references, and it applies whatever adapter the assignee uses. An agent can still set other overrides, such as `model`. Commands in `workspaceStrategy` and `workspaceRuntime` on a task get `403` for every agent, with or without the grant. So do the settings that choose instruction files (`instructionsFilePath`, `instructionsRootPath`, `instructionsEntryFile`, `instructionsBundleMode` and `agentsMdPath`) and the pairing and access settings of external agents (such as `dotWorkspaceAccess`). Agents cannot set these on an agent with `PATCH /api/agents/{agentId}` either.

On `PATCH /api/agents/{agentId}` the grant also counts in place of `agents:configure`, so the agent can update any agent in its company. Other routes that need `agents:configure` still need it.

The grant also lets the agent save a company skill file with `PATCH /api/companies/{companyId}/skills/{skillId}/files` when the company skill policy denies the edit by default. It counts like `skills:create` there. An explicit deny rule in the skill policy still wins. Other skill routes do not use it.

The grant does not let an agent change `homeMode`, external pairing keys, the budget, the status (pause, resume, terminate), permissions or an external instructions bundle, and it does not let an agent configure a `process` adapter. Create, hire and rollback routes do not use it. Only this switch saves `agents:configure_host_commands`: company imports and invite defaults drop it, and `PATCH /api/companies/{companyId}/members/{memberId}/permissions` and `PATCH /api/agents/{agentId}/permission-grants` refuse it with `400`.

## Let an agent press Retry on tasks

```
PATCH /api/agents/{agentId}/permissions
{
  "canCreateAgents": false,
  "canAssignTasks": true,
  "canRetryTasks": true
}
```

`canRetryTasks` is optional. `true` saves the agent's `tasks:retry` grant without a scope, clearing any saved scope, with you as the user who granted it, and `false` removes it. Only an instance admin can send it. Any other caller, including an agent, gets `403`. Leaving it out does not change the grant. The agent's `access` object reports `canRetryTasks: true` only while the grant works: it has no scope and the user who saved it is still an active member of the company. The agent's Retry runs as that user; see `POST /api/issues/{issueId}/retry`.

## Clear Agent Error

```
POST /api/agents/{agentId}/clear-error
```

Moves an agent from `error` back to `idle` without deleting run history or runtime diagnostics.
Only agents currently in `error` can be cleared.

## Terminate Agent

```
POST /api/agents/{agentId}/terminate
```

Permanently deactivates the agent. **Irreversible.**

## Create API Key

```
POST /api/agents/{agentId}/keys
```

Returns a long-lived API key for the agent. Store it securely — the full value is only shown once.

## Invoke Heartbeat / Wake Agent

```
POST /api/agents/{agentId}/wakeup
POST /api/agents/{agentId}/heartbeat/invoke
```

Manually triggers a wakeup or heartbeat for the agent.

- Both endpoints return `202` with the created run when a run is admitted, or `202` with a skipped response when the wake is skipped.
- `paperclip_runner` agents require task scope (`issueId`, `taskId`, or `taskKey`). A taskless wake (including a payload containing only `commentId` or an empty body) does not create a run; it records a skipped wakeup receipt with reason `heartbeat.task_required`.
- When a taskless wake is skipped for that reason, `POST /api/agents/{agentId}/wakeup` returns `202` with `{ status: "skipped", reason: "task_required", message, issueId: null, executionRunId: null, executionAgentId: null, executionAgentName: null }`. The legacy `POST /api/agents/{agentId}/heartbeat/invoke` endpoint returns `202` with `{ status: "skipped" }`.

## List Runs

```
GET /api/companies/{companyId}/heartbeat-runs?agentId={agentId}&summary=true
```

Returns recent runs, newest first. Omit `agentId` for company-wide results. A readable run dispatched by a routine includes `triggeredByRoutine: true`, even when its `invocationSource` is `assignment`. The list omits this flag for other runs and for redacted rows.

## Stop a Run

```
POST /api/heartbeat-runs/{runId}/cancel
```

Board users, and agents allowed to manage the run's task. Stops a run that is running or still waiting in line (`queued`). The caller must be able to read the run, or the response is 404. The run and its wake are cancelled, the task's execution lock is released, and a `heartbeat.cancelled` activity entry is logged. Paperclip does not start another run for that task by itself. The agent's next waiting task starts as usual.

An agent may stop a run only when it holds `tasks:manage_active_checkouts` for the run's task: the CEO, an agent above the run's agent in the reporting chain, or an agent with an explicit grant. Otherwise the response is `403` with the reason. An agent cannot stop its own current run (`409`), and a malformed run ID gives an agent `403`. A stop by an agent is recorded with `cancelledByActorType: "agent"`, `cancelledByAgentId` and `agentStopRequested: true`, and the activity entry names the agent. An agent that may not read run telemetry gets only the run's `id`, `companyId`, `agentId` and `status` in the response.

When the stopped run was still waiting in line, the task also returns from `in_progress` to `todo`, and an `issue.updated` activity entry is logged with the reason `stopped_while_waiting`. The task is left unchanged when any of these is true:

- The run had already started.
- The task is not `in_progress`.
- The task is no longer assigned to that agent, or it is assigned to a person.
- Another run holds the task's execution lock, or another run for the task is queued, running, or scheduled to retry.

Send an empty body. The optional `cancellationRequestId` is only for native runs; for any other run, the response is `409`.

## Assigned-Work Invariant Report

```
GET /api/companies/{companyId}/assigned-work-invariant
```

Board only. Read-only. Classifies every open task assigned to an agent (`todo`, `in_progress`, `blocked`): it has a live run, a pending intent that will start one, a named wait that is someone else's move, or it is a violation. Paperclip continues violations automatically; after a deploy, `violationCount` should return to 0.

The response contains:

- `checked`: the number of tasks classified, newest-updated first. At most 2,000.
- `openTasks`: the number of open agent-assigned tasks the caller may read. When it exceeds 2,000, `truncated` and `violationCountIsLowerBound` are `true`: the counts cover only the 2,000 newest tasks, so the real violation count can be higher, never lower.
- Only tasks the caller may read are counted; private tasks the caller cannot read are left out of every count and sample. On an instance with a worktree execution cutoff, the sweep skips tasks created before the cutoff, but the report still counts them.
- `ok`: counts by clause, for example `live_run`, `pending:queued_wake`, `waiting:question`.
- `violations` and `violationCount`: counts by reason (`no_pending_path`, `retry_offered`, `recovery_block`, `unknown_block`, `run_owner_gone`, `native_run_stalled`). `native_run_stalled` is a native run still marked running whose restart-recovery claim nobody renewed for 5 minutes; native recovery ends it, and it stays counted until then.
- `agentsWithStalledSlots`: up to 20 agents whose run slots are held by such stalled runs, with the number of stalled runs and of queued runs waiting behind them.
- `heldByRecoveryOwner`: violations that are blocked under an active recovery hold, which the hold's owner continues.
- `staleBlocked`: tasks blocked by recovery more than 7 days ago. They are reported, not continued.
- `settling`: tasks whose last run ended moments ago and are checked again shortly.
- `sample`: up to 20 violations with the task identifier, status and reason.

## Org Chart

```
GET /api/companies/{companyId}/org
```

Returns the full organizational tree for the company.

## List Adapter Models

```
GET /api/companies/{companyId}/adapters/{adapterType}/models
```

Returns selectable models for an adapter type.

- For `codex_local`, models are merged with OpenAI discovery when available.
- For `opencode_local`, models are discovered from `opencode models` and returned in `provider/model` format.
- `opencode_local` does not return static fallback models; if discovery is unavailable, this list can be empty.

## Config Revisions

```
GET /api/agents/{agentId}/config-revisions
POST /api/agents/{agentId}/config-revisions/{revisionId}/rollback
```

View and roll back agent configuration changes.

### Rename an instruction file

Use `PUT /api/agents/{id}/instructions-bundle/file` with `path`, `renameTo`,
`content`, and the source file's current `baseHash`. Use `null` only when the
configured root file is missing; a concurrently created root returns `409`. Renames require the same
instruction configuration permission as file writes. The managed file store
checks the source hash and destination under the agent write lock, then updates
the file and the configured root path together. A stale source or occupied
name returns `409`. External bundles must be migrated to managed storage before
using this operation. A successful response contains the renamed file detail.

### Instruction history

```
GET /api/agents/{agentId}/instructions-bundle/history?path=AGENTS.md&cursor={id}
GET /api/agents/{agentId}/instructions-bundle/revision/{revisionId}?path=AGENTS.md
GET /api/agents/{agentId}/instructions-bundle/diff?from={id}&to={id}&path=AGENTS.md
```

History lists the saves of one instruction file, newest first, with the writer
(agent or user), the run and the time of each save. `cursor` is the last `id`
of the previous page. Each `id` is one of these:

- a legacy revision ID,
- a save record ID,
- the ID of the current content, which `GET .../instructions-bundle/file`
  returns as the revision. This ID is a version-8 UUID.

The revision and diff routes accept all three kinds of ID (UUID versions 1–8).
Any other value returns `422`. Only the current content is kept for a save
record. When a save's content is no longer current, a read of that save returns
`404` with code `INSTRUCTION_REVISION_CONTENT_NOT_RETAINED`. The save stays in
the history list.

## Computer File Uploads

Upload large files directly into an agent's Paperclip Computer without buffering
payloads through Node.js or hitting the 10 MB attachment limit. All endpoints
require **board authentication** and company access. Cross-company requests
return `404` to avoid revealing agent or session existence.

```
POST /api/agents/{agentId}/computer/files/upload-sessions
PUT  /api/computer-transfers/{transferId}/content
POST /api/agents/{agentId}/computer/files/upload-sessions/{transferId}/commit
```

### 1. Create an Upload Session

```
POST /api/agents/{agentId}/computer/files/upload-sessions
```

Body fields:

| Field | Type | Required | Description |
| --- | --- | --- | --- |
| `remotePath` | string | yes | Destination path relative to `$HOME` (`data/archive.sqlite` or `~/data/archive.sqlite`). Rejects absolute paths, `..` traversal, control characters, and URIs. |
| `sizeBytes` | integer | yes | Uncompressed file size in bytes. Capped at `PAPERCLIP_COMPUTER_UPLOAD_MAX_BYTES` (default 10 GiB). |
| `transferSizeBytes` | integer | no | Compressed transfer size in bytes when `contentEncoding` is `"gzip"`. Defaults to `sizeBytes`. |
| `sha256` | string | yes | 64-character hex SHA-256 digest of the uncompressed file. |
| `contentEncoding` | `"identity" \| "gzip"` | no | Transfer encoding (default `"identity"`). |
| `overwrite` | boolean | no | Replace an existing file at `remotePath` (default `false`). |

Returns `201 Created` with `{ transferId, uploadUrl, uploadMethod, uploadHeaders, uploadTarget, remotePath, sizeBytes, sha256, contentEncoding, overwrite, expiresAt }`.

- When S3 storage is configured (`uploadTarget: "s3_presigned"`), `uploadUrl` is a short-lived SigV4 presigned `PUT` URL bound to the exact `Content-Length`. Send only `uploadHeaders` (never Paperclip's `Authorization` header) to S3.
- When local disk storage is configured (`uploadTarget: "local_stream"`), `uploadUrl` is `/api/computer-transfers/{transferId}/content`. Stream raw bytes via `PUT` with board credentials.
- Sessions expire after 15 minutes; abandoned staged objects are deleted automatically. Per-company quotas bound concurrent active sessions and staged bytes (`429`).

### 2. Commit the Upload

```
POST /api/agents/{agentId}/computer/files/upload-sessions/{transferId}/commit
```

Delivers the staged object into the agent's Paperclip Computer, decompresses if
`contentEncoding` is `"gzip"`, verifies uncompressed `sizeBytes` and `sha256`,
atomically installs the file at `$HOME/{remotePath}`, logs an
`agent.computer_file_uploaded` activity event, and deletes all versions of the
temporary staging object. Re-calling `commit` on an already-committed session
returns the cached `200 OK` response idempotently.

Common error responses:
- `400`: Invalid `remotePath`, symlink escape, or missing staged object.
- `401` / `403`: Unauthenticated or non-board actor.
- `404`: Agent or transfer session not found (or belongs to another company).
- `409`: Target file already exists with `overwrite: false`, or commit already in progress.
- `410`: Upload session expired.
- `413`: File exceeds maximum upload size.
- `422`: Agent does not have an active Paperclip Computer environment, checksum/size mismatch, or invalid gzip stream.
- `429`: Per-company active upload session or byte quota exceeded.


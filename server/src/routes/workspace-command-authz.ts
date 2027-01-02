import type { Request } from "express";
import { forbidden } from "../errors.js";

/**
 * Adapter settings that choose or shape a program on the agent's host. An
 * agent key needs the host-command grant to set them, on an agent
 * (`adapterConfig`) or on a task (`assigneeAdapterOverrides.adapterConfig`).
 */
export const LOCAL_ADAPTER_HOST_COMMAND_KEYS = [
  "command",
  "agentCommand",
  "acpAgentCommand",
  "hermesCommand",
  "args",
  "extraArgs",
  "cwd",
  "env",
  "filesystemSandboxCommand",
] as const;

/** Adapter settings that choose the instruction files a run reads. No agent key may set them. */
export const KNOWN_INSTRUCTIONS_BUNDLE_KEYS = [
  "instructionsBundleMode",
  "instructionsRootPath",
  "instructionsEntryFile",
  "instructionsFilePath",
  "agentsMdPath",
] as const;

/** Pairing and access settings of external agents (Dot, Grok Bot, Muse). No agent key may set them. */
export const EXTERNAL_AGENT_OPERATOR_KEYS = [
  "dotAttachmentAccess",
  "dotWorkspaceAccess",
  "dotBindingId",
  "externalBindingId",
  "museBindingId",
  "museGeneration",
  "museConnection",
] as const;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function hasOwn(value: Record<string, unknown>, key: string) {
  return Object.prototype.hasOwnProperty.call(value, key);
}

function prefixPath(prefix: string, key: string) {
  return prefix.length > 0 ? `${prefix}.${key}` : key;
}

function collectWorkspaceStrategyCommandPaths(raw: unknown, prefix: string): string[] {
  if (!isRecord(raw)) return [];
  const paths: string[] = [];
  if (hasOwn(raw, "provisionCommand")) {
    paths.push(prefixPath(prefix, "provisionCommand"));
  }
  if (hasOwn(raw, "runtimeProvisionCommand")) {
    paths.push(prefixPath(prefix, "runtimeProvisionCommand"));
  }
  if (hasOwn(raw, "teardownCommand")) {
    paths.push(prefixPath(prefix, "teardownCommand"));
  }
  return paths;
}

function collectWorkspaceRuntimeCommandPaths(raw: unknown, prefix: string): string[] {
  if (!isRecord(raw)) return [];
  const paths: string[] = [];
  for (const collectionKey of ["commands", "services", "jobs"] as const) {
    const entries = raw[collectionKey];
    if (!Array.isArray(entries)) continue;
    entries.forEach((entry, index) => {
      if (isRecord(entry) && hasOwn(entry, "command")) {
        paths.push(`${prefixPath(prefix, collectionKey)}[${index}].command`);
      }
    });
  }
  return paths;
}

function collectExecutionWorkspaceConfigCommandPaths(raw: unknown, prefix: string): string[] {
  if (!isRecord(raw)) return [];
  const paths: string[] = [];
  if (hasOwn(raw, "provisionCommand")) {
    paths.push(prefixPath(prefix, "provisionCommand"));
  }
  if (hasOwn(raw, "runtimeProvisionCommand")) {
    paths.push(prefixPath(prefix, "runtimeProvisionCommand"));
  }
  if (hasOwn(raw, "teardownCommand")) {
    paths.push(prefixPath(prefix, "teardownCommand"));
  }
  if (hasOwn(raw, "cleanupCommand")) {
    paths.push(prefixPath(prefix, "cleanupCommand"));
  }
  paths.push(
    ...collectWorkspaceRuntimeCommandPaths(
      raw.workspaceRuntime,
      prefixPath(prefix, "workspaceRuntime"),
    ),
  );
  return paths;
}

export function assertNoAgentHostWorkspaceCommandMutation(req: Request, paths: string[]) {
  if (req.actor.type !== "agent" || paths.length === 0) return;
  throw forbidden(
    `Agent keys cannot modify host-executed workspace commands (${paths.join(", ")}).`,
  );
}

export function collectAgentAdapterWorkspaceCommandPaths(
  adapterConfig: unknown,
  prefix = "adapterConfig",
): string[] {
  if (!isRecord(adapterConfig)) return [];
  return [
    ...collectWorkspaceStrategyCommandPaths(adapterConfig.workspaceStrategy, `${prefix}.workspaceStrategy`),
    ...collectWorkspaceRuntimeCommandPaths(adapterConfig.workspaceRuntime, `${prefix}.workspaceRuntime`),
  ];
}

export function collectProjectExecutionWorkspaceCommandPaths(policy: unknown): string[] {
  if (!isRecord(policy)) return [];
  return [
    ...collectWorkspaceStrategyCommandPaths(
      policy.workspaceStrategy,
      "executionWorkspacePolicy.workspaceStrategy",
    ),
    ...collectWorkspaceRuntimeCommandPaths(
      policy.workspaceRuntime,
      "executionWorkspacePolicy.workspaceRuntime",
    ),
  ];
}

export function collectProjectWorkspaceCommandPaths(
  workspacePatch: unknown,
  prefix = "",
): string[] {
  if (!isRecord(workspacePatch)) return [];
  const paths = hasOwn(workspacePatch, "cleanupCommand")
    ? [prefixPath(prefix, "cleanupCommand")]
    : [];
  if (isRecord(workspacePatch.runtimeConfig)) {
    paths.push(
      ...collectWorkspaceRuntimeCommandPaths(
        workspacePatch.runtimeConfig.workspaceRuntime,
        prefixPath(prefix, "runtimeConfig.workspaceRuntime"),
      ),
    );
  }
  if (isRecord(workspacePatch.metadata) && isRecord(workspacePatch.metadata.runtimeConfig)) {
    paths.push(
      ...collectWorkspaceRuntimeCommandPaths(
        workspacePatch.metadata.runtimeConfig.workspaceRuntime,
        prefixPath(prefix, "metadata.runtimeConfig.workspaceRuntime"),
      ),
    );
  }
  return paths;
}

export function collectIssueWorkspaceCommandPaths(input: {
  executionWorkspaceSettings?: unknown;
  assigneeAdapterOverrides?: unknown;
}): string[] {
  const paths: string[] = [];
  if (isRecord(input.executionWorkspaceSettings)) {
    paths.push(
      ...collectWorkspaceStrategyCommandPaths(
        input.executionWorkspaceSettings.workspaceStrategy,
        "executionWorkspaceSettings.workspaceStrategy",
      ),
    );
    paths.push(
      ...collectWorkspaceRuntimeCommandPaths(
        input.executionWorkspaceSettings.workspaceRuntime,
        "executionWorkspaceSettings.workspaceRuntime",
      ),
    );
  }
  if (isRecord(input.assigneeAdapterOverrides)) {
    paths.push(
      ...collectAgentAdapterWorkspaceCommandPaths(
        input.assigneeAdapterOverrides.adapterConfig,
        "assigneeAdapterOverrides.adapterConfig",
      ),
    );
  }
  return paths;
}

function collectIssueAdapterOverridePaths(assigneeAdapterOverrides: unknown, keys: readonly string[]): string[] {
  if (!isRecord(assigneeAdapterOverrides)) return [];
  const adapterConfig = assigneeAdapterOverrides.adapterConfig;
  if (!isRecord(adapterConfig)) return [];
  return keys
    .filter((key) => adapterConfig[key] !== undefined)
    .map((key) => `assigneeAdapterOverrides.adapterConfig.${key}`);
}

/**
 * Host-command settings a task puts on top of its assignee's adapterConfig.
 * The assignee's adapter type does not matter: the task can be reassigned
 * later, and the overrides stay on it.
 */
export function collectIssueAdapterHostCommandPaths(assigneeAdapterOverrides: unknown): string[] {
  return collectIssueAdapterOverridePaths(assigneeAdapterOverrides, LOCAL_ADAPTER_HOST_COMMAND_KEYS);
}

/** Settings in a task's adapter overrides that only an operator may choose. */
export function collectIssueAdapterOperatorOnlyPaths(assigneeAdapterOverrides: unknown): string[] {
  return collectIssueAdapterOverridePaths(assigneeAdapterOverrides, [
    ...KNOWN_INSTRUCTIONS_BUNDLE_KEYS,
    ...EXTERNAL_AGENT_OPERATOR_KEYS,
  ]);
}

export function collectExecutionWorkspaceCommandPaths(input: {
  config?: unknown;
  metadata?: unknown;
}): string[] {
  const paths: string[] = [];
  if (input.config !== undefined) {
    paths.push(...collectExecutionWorkspaceConfigCommandPaths(input.config, "config"));
  }
  if (isRecord(input.metadata) && hasOwn(input.metadata, "config")) {
    paths.push(...collectExecutionWorkspaceConfigCommandPaths(input.metadata.config, "metadata.config"));
  }
  return paths;
}

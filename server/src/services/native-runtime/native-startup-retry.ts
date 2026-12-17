import { createHash } from "node:crypto";
import { and, desc, eq, gte, inArray, ne, or, sql } from "drizzle-orm";
import { connectionGrants, heartbeatRuns, toolConnections, type Db } from "@paperclipai/db";
import { readProviderFailure, type ProviderFailure } from "@paperclipai/shared";
import { logger } from "../../middleware/logger.js";
import { aiRoutingHarness } from "@paperclipai/shared";
import { infrastructureRetryDelayMs, PROVIDER_LIMIT_DEFAULT_COOLDOWN_MS } from "../system-recovery-state.js";
import { isProviderQuotaActionRequired, parseProviderQuotaClockReset } from "../provider-quota-reset.js";
import { ANTIGRAVITY_CLI_QUOTA_SCOPE } from "../antigravity-swarm-refusal.js";

/** Categories that report an exhausted account or request allowance. */
const PROVIDER_LIMIT_CATEGORIES = ["rate_limit", "quota_exhausted"];
/** Run errors that record an exhausted allowance without a typed provider failure. */
const PROVIDER_LIMIT_ERROR_CODES = ["native_provider_usage_limit", "provider_quota"];
/** Limit evidence older than this is ignored, and no limit holds a retry longer. */
const NATIVE_PROVIDER_LIMIT_WINDOW_MS = 24 * 60 * 60_000;
const LIMIT_EVIDENCE_ROWS = 20;

type ProviderLimitEvidence = {
  resetAt: number; resetReported: boolean; category: string; sourceRunId: string | null; grantId?: string | null; harness?: string | null;
};

function limitEvidence(failure: ProviderFailure | null, observedAt: Date, sourceRunId: string | null): ProviderLimitEvidence | null {
  if (!failure || !PROVIDER_LIMIT_CATEGORIES.includes(failure.category)) return null;
  if (isProviderQuotaActionRequired({ resultJson: { providerFailure: failure } }, observedAt)) return null;
  const retryAt = failure.retryAt ? Date.parse(failure.retryAt) : Number.NaN;
  if (Number.isFinite(retryAt)) return { resetAt: retryAt, resetReported: true, category: failure.category, sourceRunId };
  // ACP harnesses report the reset only in the provider's own wording.
  const clockReset = parseProviderQuotaClockReset(failure.message, observedAt);
  return clockReset
    ? { resetAt: clockReset.getTime(), resetReported: true, category: failure.category, sourceRunId }
    : { resetAt: observedAt.getTime() + PROVIDER_LIMIT_DEFAULT_COOLDOWN_MS, resetReported: false, category: failure.category, sourceRunId };
}

/**
 * The AI credential a provider limit is checked against. A limit belongs to
 * the credential it was reported on, so evidence from another credential, or
 * from one that was revoked or removed, does not hold work.
 */
export type ProviderLimitCredential =
  /**
   * No managed AI connection: the harness signs in with the host's own account.
   * Each harness has its own sign-in (Claude Code and Codex are different
   * accounts), so `harness` names it; null when it is not known.
   */
  | { kind: "host"; harness: string | null }
  /** The managed connection grants the next run may use. */
  | { kind: "grants"; grantIds: readonly string[] }
  /** A managed connection whose account is chosen only when the run starts. */
  | { kind: "unresolved" };

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * The run-context key naming the provider quota a run draws on when one
 * credential reaches more than one quota (for example Google's Antigravity CLI,
 * which bills a different pool than the same account's ordinary route). A limit
 * holds only runs on the same credential AND the same quota scope. Absent (all
 * rows saved before scopes existed, and every ordinary run) is the credential's
 * default quota.
 */
export const PROVIDER_QUOTA_SCOPE_CONTEXT_KEY = "providerQuotaScope";
const QUOTA_SCOPE_PATTERN = /^[a-z][a-z0-9_]{0,63}$/;

/**
 * The quota scope a run drew on; null is the credential's default quota. A run
 * that executed the Antigravity swarm route draws on the CLI's own pool even
 * when its context lacks the field (runs started before scopes existed, and
 * their retries), so the executed provider mode in its runner profile decides.
 */
export function runProviderQuotaScope(contextSnapshot: unknown, runnerProfileJson?: unknown): string | null {
  const value = contextSnapshot && typeof contextSnapshot === "object"
    ? (contextSnapshot as Record<string, unknown>)[PROVIDER_QUOTA_SCOPE_CONTEXT_KEY] : undefined;
  if (typeof value === "string" && QUOTA_SCOPE_PATTERN.test(value)) return value;
  const profile = runnerProfileJson && typeof runnerProfileJson === "object" ? runnerProfileJson as Record<string, unknown> : {};
  const input = profile.nativeExecutionInput && typeof profile.nativeExecutionInput === "object" ? profile.nativeExecutionInput as Record<string, unknown> : {};
  const provider = input.provider && typeof input.provider === "object" ? input.provider as Record<string, unknown> : {};
  return provider.kind === "acpx" && provider.agent === "antigravity" && provider.mode === "swarm" ? ANTIGRAVITY_CLI_QUOTA_SCOPE : null;
}

function quotaScopeEvidenceFilter(scope: string | null) {
  // The same derivation as runProviderQuotaScope, in SQL, so old swarm evidence holds only swarms.
  const executed = sql`${heartbeatRuns.runnerProfileJson} -> 'nativeExecutionInput' -> 'provider'`;
  const recorded = sql`coalesce(${heartbeatRuns.contextSnapshot} ->> ${PROVIDER_QUOTA_SCOPE_CONTEXT_KEY},
    case when ${executed} ->> 'kind' = 'acpx' and ${executed} ->> 'agent' = 'antigravity' and ${executed} ->> 'mode' = 'swarm'
      then ${ANTIGRAVITY_CLI_QUOTA_SCOPE} end)`;
  return scope === null ? sql`${recorded} is null` : sql`${recorded} = ${scope}`;
}

/**
 * The harness a run used (the same names as aiRoutingHarness), from the adapter
 * dispatch recorded when the run was claimed and, on the runner, the provider
 * it executed. Null when the run recorded neither: such a row is not tied to
 * one harness, so it applies to every harness, as all rows did before.
 */
export function runProviderLimitHarness(runnerProfileJson: unknown): string | null {
  const record = (value: unknown) => value && typeof value === "object" ? value as Record<string, unknown> : {};
  const profile = record(runnerProfileJson);
  const adapterType = record(profile.adapterDispatch).adapterType;
  if (typeof adapterType !== "string" || adapterType === "") return null;
  if (adapterType !== "paperclip_runner") return adapterType;
  const provider = record(record(profile.nativeExecutionInput).provider);
  return typeof provider.kind === "string" ? aiRoutingHarness(adapterType, provider.kind, provider.agent) : null;
}

/** runProviderLimitHarness in SQL, for the evidence read. Keep the two in step. */
function harnessEvidenceColumn() {
  const adapterType = sql`${heartbeatRuns.runnerProfileJson} #>> '{adapterDispatch,adapterType}'`;
  const kind = sql`${heartbeatRuns.runnerProfileJson} #>> '{nativeExecutionInput,provider,kind}'`;
  const agent = sql`${heartbeatRuns.runnerProfileJson} #>> '{nativeExecutionInput,provider,agent}'`;
  return sql<string | null>`case
    when coalesce(${adapterType}, '') = '' then null
    when ${adapterType} <> 'paperclip_runner' then ${adapterType}
    when jsonb_typeof(${heartbeatRuns.runnerProfileJson} #> '{nativeExecutionInput,provider,kind}') is distinct from 'string' then null
    when ${kind} = 'acpx' and ${agent} = 'copilot' then 'copilot_runtime'
    when ${kind} = 'acpx' and ${agent} = 'antigravity' then 'antigravity_runtime'
    when ${kind} = 'acpx' and ${agent} in ('claude', 'grok', 'pi') then ${agent} || '_local'
    when ${kind} in ('claude', 'codex', 'opencode', 'grok', 'pi') then ${kind} || '_local'
    else 'unsupported' end`;
}

/** The credential a run used, from the account and harness it recorded when it started. */
export function runProviderLimitCredential(contextSnapshot: unknown, runnerProfileJson?: unknown): ProviderLimitCredential {
  const grantId = recordedGrantId(contextSnapshot);
  return grantId ? { kind: "grants", grantIds: [grantId] } : { kind: "host", harness: runProviderLimitHarness(runnerProfileJson) };
}

function recordedGrantId(contextSnapshot: unknown): string | null {
  const snapshot = contextSnapshot && typeof contextSnapshot === "object" ? contextSnapshot as Record<string, unknown> : {};
  const connection = snapshot.aiConnection && typeof snapshot.aiConnection === "object"
    ? snapshot.aiConnection as Record<string, unknown> : {};
  return typeof connection.grantId === "string" && UUID_PATTERN.test(connection.grantId) ? connection.grantId : null;
}

/**
 * Whether evidence recorded on `evidenceGrantId` (null: the host's account)
 * still describes the credential the agent would use now.
 */
function evidenceApplies(evidenceGrantId: string | null, credential: ProviderLimitCredential, activeGrantIds: ReadonlySet<string>) {
  // credentialEvidenceFilter already left out host rows from another harness.
  if (evidenceGrantId === null) return credential.kind === "host";
  if (!activeGrantIds.has(evidenceGrantId)) return false;
  if (credential.kind === "grants") return credential.grantIds.includes(evidenceGrantId);
  return credential.kind === "unresolved";
}

/** Narrows the evidence read to the checked credential, so other accounts never crowd it out. */
function credentialEvidenceFilter(credential: ProviderLimitCredential) {
  const recorded = sql`${heartbeatRuns.contextSnapshot} -> 'aiConnection' ->> 'grantId'`;
  if (credential.kind === "host") {
    // Another harness's sign-in is another account. A row with no recorded harness applies to all.
    const harness = harnessEvidenceColumn();
    return [sql`${recorded} is null`, ...(credential.harness === null ? [] : [sql`(${harness} is null or ${harness} = ${credential.harness})`])];
  }
  if (credential.kind === "grants") return [inArray(recorded, [...credential.grantIds])];
  return [];
}

/**
 * Whether any recent run of the agent recorded a provider limit, on any
 * account. Without one no account can be held, so callers skip resolving the
 * account the next run would use. Never decides that a limit applies.
 */
export async function agentHasProviderLimitEvidence(db: Db, input: {
  companyId: string; agentId: string; runId?: string; now: Date;
}): Promise<boolean> {
  const [row] = await db.select({ id: heartbeatRuns.id }).from(heartbeatRuns).where(and(
    eq(heartbeatRuns.companyId, input.companyId),
    eq(heartbeatRuns.agentId, input.agentId),
    gte(heartbeatRuns.startedAt, new Date(input.now.getTime() - NATIVE_PROVIDER_LIMIT_WINDOW_MS)),
    ...(input.runId ? [ne(heartbeatRuns.id, input.runId)] : []),
    or(
      inArray(heartbeatRuns.errorCode, PROVIDER_LIMIT_ERROR_CODES),
      inArray(sql<string>`${heartbeatRuns.resultJson} #>> '{providerFailure,category}'`, PROVIDER_LIMIT_CATEGORIES),
    ),
  )).limit(1);
  return Boolean(row);
}

export type AgentProviderLimitCooldown = {
  /** When the agent's provider allowance is expected to return. */
  resetAt: Date;
  /** False when no reset was reported and the default cooldown applies. */
  resetReported: boolean;
  category: string;
  /** The run whose failure recorded the latest reset. */
  sourceRunId: string | null;
  /** The connection grant the limit was reported on; null for the host's own account. */
  grantId: string | null;
  /** The harness whose host sign-in the limit was reported on; null for a grant or an unknown harness. */
  harness: string | null;
};

/**
 * The latest known provider limit for this agent's credential, from the
 * current failure or from the agent's recent runs on that same credential. A
 * later successful run on the credential clears older evidence. Evidence from
 * another credential, or from a revoked or removed one, never applies.
 */
export async function agentProviderLimitCooldown(db: Db, input: {
  companyId: string;
  agentId: string;
  /** Excluded from the evidence; the caller supplies its own failure. */
  runId?: string;
  failure?: ProviderFailure | null;
  /** The credential being checked. The caller's failure was reported on it. */
  credential: ProviderLimitCredential;
  /** The quota scope being checked (see PROVIDER_QUOTA_SCOPE_CONTEXT_KEY); null or absent is the default quota. */
  quotaScope?: string | null;
  now: Date;
}): Promise<AgentProviderLimitCooldown | null> {
  if (isProviderQuotaActionRequired({ resultJson: { providerFailure: input.failure } }, input.now)) return null;
  const now = input.now.getTime();
  let latest = limitEvidence(input.failure ?? null, input.now, input.runId ?? null);
  const rows = await db
    .select({
      id: heartbeatRuns.id,
      status: heartbeatRuns.status,
      errorCode: heartbeatRuns.errorCode,
      observedAt: sql<Date>`coalesce(${heartbeatRuns.finishedAt}, ${heartbeatRuns.updatedAt})`.mapWith(heartbeatRuns.updatedAt),
      providerFailure: sql<unknown>`${heartbeatRuns.resultJson} -> 'providerFailure'`,
      retryNotBefore: sql<string | null>`${heartbeatRuns.resultJson} ->> 'retryNotBefore'`,
      contextSnapshot: sql<unknown>`jsonb_build_object('aiConnection', ${heartbeatRuns.contextSnapshot} -> 'aiConnection')`,
      harness: harnessEvidenceColumn(),
    })
    .from(heartbeatRuns)
    .where(and(
      eq(heartbeatRuns.companyId, input.companyId),
      eq(heartbeatRuns.agentId, input.agentId),
      gte(heartbeatRuns.startedAt, new Date(now - NATIVE_PROVIDER_LIMIT_WINDOW_MS)),
      ...(input.runId ? [ne(heartbeatRuns.id, input.runId)] : []),
      ...credentialEvidenceFilter(input.credential),
      // Another quota's limits, and its successes, say nothing about this one.
      quotaScopeEvidenceFilter(input.quotaScope ?? null),
      or(
        eq(heartbeatRuns.status, "succeeded"),
        inArray(heartbeatRuns.errorCode, PROVIDER_LIMIT_ERROR_CODES),
        inArray(sql<string>`${heartbeatRuns.resultJson} #>> '{providerFailure,category}'`, PROVIDER_LIMIT_CATEGORIES),
      ),
    ))
    .orderBy(desc(sql`coalesce(${heartbeatRuns.finishedAt}, ${heartbeatRuns.updatedAt})`))
    .limit(LIMIT_EVIDENCE_ROWS);
  const recordedGrantIds = [...new Set(rows.flatMap(row => recordedGrantId(row.contextSnapshot) ?? []))];
  const activeGrantRows = recordedGrantIds.length === 0 ? [] : await db
    .select({
      id: connectionGrants.id,
      paidCreditsEnabledAt: sql<string | null>`case when (${toolConnections.config} -> 'ai' ->> 'usePaidCredits') is distinct from 'false' then ${toolConnections.config} ->> 'aiPaidCreditsEnabledAt' else null end`,
    })
    .from(connectionGrants)
    .innerJoin(toolConnections, eq(toolConnections.id, connectionGrants.connectionId))
    .where(and(
      eq(connectionGrants.companyId, input.companyId),
      inArray(connectionGrants.id, recordedGrantIds),
      eq(connectionGrants.status, "active"),
    ));
  const activeGrantIds = new Set(activeGrantRows.map(row => row.id));
  const paidCreditsEnabledAtByGrant = new Map<string, number>();
  for (const grant of activeGrantRows) {
    const parsed = grant.paidCreditsEnabledAt ? Date.parse(grant.paidCreditsEnabledAt) : Number.NaN;
    if (Number.isFinite(parsed)) paidCreditsEnabledAtByGrant.set(grant.id, parsed);
  }
  for (const row of rows) {
    const grantId = recordedGrantId(row.contextSnapshot);
    // Another credential's outcome says nothing about this one.
    if (!evidenceApplies(grantId, input.credential, activeGrantIds)) continue;
    // The provider accepted work after this point, so its allowance was restored.
    if (row.status === "succeeded") break;
    // Enabling paid credits on the connection supersedes earlier quota-exhaustion evidence.
    const enabledAt = grantId ? paidCreditsEnabledAtByGrant.get(grantId) : undefined;
    if (enabledAt !== undefined && row.observedAt.getTime() < enabledAt) break;
    const failure = readProviderFailure(row.providerFailure);
    // A newer billing refusal supersedes an older estimate or reported reset.
    if (isProviderQuotaActionRequired({ resultJson: { providerFailure: failure } }, row.observedAt)) break;
    let recorded = limitEvidence(failure, row.observedAt, row.id);
    if (recorded === null && PROVIDER_LIMIT_ERROR_CODES.includes(row.errorCode ?? "")) {
      const reset = row.retryNotBefore ? Date.parse(row.retryNotBefore) : Number.NaN;
      recorded = Number.isFinite(reset)
        ? { resetAt: reset, resetReported: true, category: "quota_exhausted", sourceRunId: row.id }
        : { resetAt: row.observedAt.getTime() + PROVIDER_LIMIT_DEFAULT_COOLDOWN_MS, resetReported: false, category: "quota_exhausted", sourceRunId: row.id };
    }
    if (recorded) {
      recorded.grantId = recordedGrantId(row.contextSnapshot);
      recorded.harness = recorded.grantId === null ? row.harness : null;
    }
    if (recorded && (!latest || recorded.resetAt > latest.resetAt)) latest = recorded;
  }
  if (!latest || latest.resetAt <= now) return null;
  return {
    resetAt: new Date(Math.min(latest.resetAt, now + NATIVE_PROVIDER_LIMIT_WINDOW_MS)),
    resetReported: latest.resetReported,
    category: latest.category,
    sourceRunId: latest.sourceRunId,
    grantId: latest.grantId !== undefined ? latest.grantId
      : input.credential.kind === "grants" && input.credential.grantIds.length === 1 ? input.credential.grantIds[0] : null,
    harness: latest.harness !== undefined ? latest.harness : input.credential.kind === "host" ? input.credential.harness : null,
  };
}

/**
 * Schedules a same-run bootstrap retry after a failure that provably came
 * before provider work. The attempt budget stays with the coordinator; this
 * adds exponential backoff and waits out a known provider limit.
 */
export async function planNativeStartupRetry(input: {
  db: Db;
  binding: { companyId: string; agentId: string; runId: string };
  attempt: number;
  retryable: boolean;
  failure: ProviderFailure | null;
  now: Date;
}): Promise<{ nextAttemptAt: Date | null; providerCooldownAt: Date | null }> {
  if (isProviderQuotaActionRequired({ resultJson: { providerFailure: input.failure } }, input.now))
    return { nextAttemptAt: null, providerCooldownAt: null };
  // Limit evidence only refines the schedule. A failed read must not stop the
  // failure from settling, so the retry falls back to plain backoff.
  const providerCooldownAt = await input.db
    .select({ contextSnapshot: heartbeatRuns.contextSnapshot, runnerProfileJson: heartbeatRuns.runnerProfileJson }).from(heartbeatRuns)
    .where(and(eq(heartbeatRuns.companyId, input.binding.companyId), eq(heartbeatRuns.id, input.binding.runId)))
    .then(([run]) => agentProviderLimitCooldown(input.db, {
      companyId: input.binding.companyId,
      agentId: input.binding.agentId,
      runId: input.binding.runId,
      failure: input.failure,
      // The failure was reported on the account this run started with.
      credential: runProviderLimitCredential(run?.contextSnapshot, run?.runnerProfileJson),
      quotaScope: runProviderQuotaScope(run?.contextSnapshot, run?.runnerProfileJson),
      now: input.now,
    })).then((cooldown) => cooldown?.resetAt ?? null, (error: unknown) => {
    logger.warn({ err: error, runId: input.binding.runId }, "native provider limit evidence unavailable");
    return null;
  });
  if (!input.retryable) return { nextAttemptAt: null, providerCooldownAt };
  // Persisted with the failure, so a restart keeps the same jitter.
  const sample = createHash("sha256").update(`${input.binding.runId}:${input.attempt}`)
    .digest().readUInt32BE(0) / 0xffffffff;
  const from = Math.max(input.now.getTime(), providerCooldownAt?.getTime() ?? 0);
  return {
    nextAttemptAt: new Date(from + infrastructureRetryDelayMs(input.attempt, sample)),
    providerCooldownAt,
  };
}

export function nativeStartupRetryExhaustedAction(attempts: number, providerCooldownAt: Date | null) {
  return `Provider startup failed on ${attempts} attempts before any provider work began. Automatic retries are stopped.${
    providerCooldownAt ? ` The provider usage limit for this agent is expected to reset at ${providerCooldownAt.toISOString()}.` : ""
  } Check the agent's AI connection and provider usage, then retry the task.`;
}

export function nativeStartupRetryWait(providerCooldownAt: Date | null) {
  return providerCooldownAt ? ` after the provider usage limit resets at ${providerCooldownAt.toISOString()}` : "";
}

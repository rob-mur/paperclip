import { sql } from "drizzle-orm";
import type { Db } from "@paperclipai/db";
import type { InstanceUsageGuardSettings } from "@paperclipai/shared";
import { personOriginRunSql } from "./queued-run-line.js";

/**
 * Usage guard: before a new run starts, read one combined usage figure from an
 * instance-configured endpoint and hold the run while usage is at or above its
 * lane's line. Owner runs are never held; background runs stop first.
 *
 * A held run stays queued with a wake hold of kind "usage" (see wake-hold.ts):
 * dispatch skips it until the hold ends, then the guard reads usage again. A
 * run already running is never touched. When the endpoint cannot be read, or
 * its data is stale, runs start and a warning is logged.
 */

export type UsageWindow = { usedPct: number; resetsAt: string };
export type UsageSnapshot = { generatedAt: string; fiveHour: UsageWindow; weekly: UsageWindow };
export type UsageLane = "owner" | "agent" | "background";
export type UsageWindowName = "fiveHour" | "weekly";

/** Saved on a held run's context for display: why it waits and when it should start. */
export const USAGE_HOLD_CONTEXT_KEY = "usageHold";
export type UsageHold = {
  /** When dispatch looks again: the expected start, or sooner to catch an early drop. */
  until: string;
  /** Reset of the window that holds the run (the later one when both do). */
  expectedStartAt: string;
  window: UsageWindowName;
  usedPct: number;
  threshold: number;
  lane: Exclude<UsageLane, "owner">;
};

export const USAGE_STALE_MS = 10 * 60_000;
export const USAGE_RECHECK_MS = 5 * 60_000;
export const USAGE_CACHE_MS = 60_000;
export const USAGE_FETCH_TIMEOUT_MS = 5_000;

export const DEFAULT_USAGE_GUARD_SETTINGS: InstanceUsageGuardSettings = {
  enabled: false, endpointUrl: null, backgroundPct: 80, agentPct: 90,
};

function parseWindow(value: unknown): UsageWindow | null {
  if (!value || typeof value !== "object") return null;
  const { usedPct, resetsAt } = value as Record<string, unknown>;
  if (typeof usedPct !== "number" || !Number.isFinite(usedPct)) return null;
  if (typeof resetsAt !== "string" || Number.isNaN(Date.parse(resetsAt))) return null;
  return { usedPct, resetsAt };
}

/** The fields the guard needs from the endpoint body, or null when they are missing. */
export function parseUsageSnapshot(body: unknown): UsageSnapshot | null {
  if (!body || typeof body !== "object") return null;
  const record = body as Record<string, unknown>;
  if (typeof record.generatedAt !== "string" || Number.isNaN(Date.parse(record.generatedAt))) return null;
  const fiveHour = parseWindow(record.fiveHour);
  const weekly = parseWindow(record.weekly);
  return fiveHour && weekly ? { generatedAt: record.generatedAt, fiveHour, weekly } : null;
}

/** Whether any lane could be held at this usage, so lane lookup can be skipped. */
export function usageCouldHold(usage: UsageSnapshot, settings: Pick<InstanceUsageGuardSettings, "backgroundPct" | "agentPct">): boolean {
  const lowest = Math.min(settings.backgroundPct, settings.agentPct);
  return usage.fiveHour.usedPct >= lowest || usage.weekly.usedPct >= lowest;
}

/** The hold for a run in `lane` at this usage, or null when it may start. */
export function decideUsageHold(lane: UsageLane, usage: UsageSnapshot,
  settings: Pick<InstanceUsageGuardSettings, "backgroundPct" | "agentPct">, now = Date.now()): UsageHold | null {
  if (lane === "owner") return null;
  const threshold = lane === "background" ? settings.backgroundPct : settings.agentPct;
  const over = (["fiveHour", "weekly"] as const)
    .filter(name => usage[name].usedPct >= threshold)
    .map(name => ({ name, ...usage[name], resetsAtMs: Date.parse(usage[name].resetsAt) }));
  if (!over.length) return null;
  const binding = over.reduce((a, b) => (b.resetsAtMs > a.resetsAtMs ? b : a));
  // A reset already passed while the endpoint has not caught up: look again soon.
  const expectedStartAt = Math.max(binding.resetsAtMs, now);
  const until = Math.max(Math.min(expectedStartAt, now + USAGE_RECHECK_MS), now + USAGE_CACHE_MS);
  return {
    until: new Date(until).toISOString(), expectedStartAt: new Date(expectedStartAt).toISOString(),
    window: binding.name, usedPct: binding.usedPct, threshold, lane,
  };
}

type WarnLogger = { warn: (obj: Record<string, unknown>, msg: string) => void };

/** Reads the endpoint with a short timeout and a one-minute cache. Returns
 * null, after a rate-limited warning, when it cannot be read or is stale. */
export function createUsageReader(options: {
  fetchImpl?: typeof fetch; now?: () => number; logger: WarnLogger;
}) {
  const fetchImpl = options.fetchImpl ?? fetch;
  const now = options.now ?? Date.now;
  let cached: { url: string; at: number; usage: UsageSnapshot | null } | null = null;
  let lastWarnAt = 0;
  const warn = (url: string, problem: string) => {
    if (now() - lastWarnAt < USAGE_RECHECK_MS) return;
    lastWarnAt = now();
    options.logger.warn({ endpointUrl: url, problem }, "usage guard: usage figure unavailable; runs start unguarded");
  };
  return async function readUsage(url: string): Promise<UsageSnapshot | null> {
    if (cached && cached.url === url && now() - cached.at < USAGE_CACHE_MS) {
      return cached.usage && now() - Date.parse(cached.usage.generatedAt) <= USAGE_STALE_MS ? cached.usage : null;
    }
    let usage: UsageSnapshot | null = null;
    try {
      const response = await fetchImpl(url, { signal: AbortSignal.timeout(USAGE_FETCH_TIMEOUT_MS),
        headers: { accept: "application/json" } });
      if (!response.ok) warn(url, `HTTP ${response.status}`);
      else {
        usage = parseUsageSnapshot(await response.json());
        if (!usage) warn(url, "unexpected response shape");
      }
    } catch (error) {
      warn(url, error instanceof Error ? error.message : String(error));
    }
    cached = { url, at: now(), usage };
    if (usage && now() - Date.parse(usage.generatedAt) > USAGE_STALE_MS) {
      warn(url, `stale data generated at ${usage.generatedAt}`);
      return null;
    }
    return usage;
  };
}

/** Which lane a queued run is in. Owner: anything in its source chain was a
 * person's wake, Retry or run. Background: its task, or an ancestor task, was
 * created by a routine, or it has no task and came from a timer or automation.
 * Agent work: every other run. */
export async function classifyUsageLane(db: Db, run: {
  id: string; companyId: string; invocationSource: string; triggerDetail: string | null;
  issueId: string | null;
}): Promise<UsageLane> {
  if (run.invocationSource === "on_demand" && run.triggerDetail === "manual") return "owner";
  const result = await db.execute<{ person: boolean; routine: boolean }>(sql`select
    ${personOriginRunSql(sql`${run.companyId}::uuid`, sql`${run.id}::uuid`)} as person,
    ${run.issueId ? sql`exists (
      with recursive tree(id, parent_id, origin_kind, depth) as (
        select id, parent_id, origin_kind, 0 from issues where company_id = ${run.companyId}::uuid and id = ${run.issueId}::uuid
        union all
        select parent.id, parent.parent_id, parent.origin_kind, tree.depth + 1 from tree
        join issues parent on parent.company_id = ${run.companyId}::uuid and parent.id = tree.parent_id
        where tree.depth < 32)
      select 1 from tree where origin_kind = 'routine_execution')` : sql`false`} as routine`);
  const [row] = [...result];
  if (row?.person) return "owner";
  if (row?.routine) return "background";
  if (!run.issueId && (run.invocationSource === "timer" || run.invocationSource === "automation")) return "background";
  return "agent";
}

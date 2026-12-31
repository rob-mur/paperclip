import { DEFAULT_WAKE_HOLD_MINUTES, type InstanceGeneralSettings } from "@paperclipai/shared";
import { PERSON_WAKE_REASONS } from "./queued-run-dispatch-order.js";

/**
 * Wake hold: a comment or background wake for a task with no queued or running
 * run waits a few minutes before its run starts, so later wakes for the same
 * agent and task join that one run instead of starting their own.
 *
 * The hold end is saved on the queued run's context as `wakeHoldUntil`
 * (ISO time). Dispatch skips the run until then; queued-run liveness counts
 * from the hold end, not from when the run was queued.
 */
export const WAKE_HOLD_CONTEXT_KEY = "wakeHoldUntil";
/** Which hold set `wakeHoldUntil`: "comment", "background", or "usage" (usage-guard.ts). */
export const WAKE_HOLD_KIND_CONTEXT_KEY = "wakeHoldKind";

export type WakeHoldKind = "comment" | "background" | "usage";

export type WakeHoldSettings = Pick<InstanceGeneralSettings, "holdBackgroundWakes" | "holdCommentWakes" | "wakeHoldMinutes">;

const COMMENT_WAKE_REASONS: ReadonlySet<string> = new Set([
  "issue_commented",
  "issue_reopened_via_comment",
  "issue_comment_mentioned",
]);

// A person chose these, so they start at once.
const NEVER_HELD_WAKE_REASONS: ReadonlySet<string> = new Set([
  "issue_assigned",
  "approval_approved",
  "approval_rejected",
  "approval_cancelled",
  "approval_pending",
  "execution_approval_requested",
  ...PERSON_WAKE_REASONS,
]);

export type WakeHoldFacts = {
  source: string;
  triggerDetail: string | null;
  reason: string | null;
  issueId: string | null;
  manualUserWake?: boolean;
  /** Saved receipts and promoted waits already waited, or carry a person's direct request. */
  hasExactReceipt?: boolean;
};

/** `PAPERCLIP_WAKE_HOLD=off` starts every wake at once, whatever the instance settings say. */
export function wakeHoldOffByEnv(env: NodeJS.ProcessEnv = process.env): boolean {
  return env.PAPERCLIP_WAKE_HOLD?.trim().toLowerCase() === "off";
}

/** Which hold a wake is subject to, or null when it must start at once. */
export function classifyWakeHold(wake: WakeHoldFacts): WakeHoldKind | null {
  if (!wake.issueId || wake.manualUserWake || wake.hasExactReceipt) return null;
  if (wake.source !== "automation" || wake.triggerDetail === "manual") return null;
  if (!wake.reason || NEVER_HELD_WAKE_REASONS.has(wake.reason)) return null;
  return COMMENT_WAKE_REASONS.has(wake.reason) ? "comment" : "background";
}

/** When a new run for this wake may start, or null when it is not held. */
export function wakeHoldUntil(kind: WakeHoldKind | null, settings: WakeHoldSettings, now = Date.now()): Date | null {
  if (!kind) return null;
  if (kind === "comment" ? !settings.holdCommentWakes : !settings.holdBackgroundWakes) return null;
  const minutes = settings.wakeHoldMinutes ?? DEFAULT_WAKE_HOLD_MINUTES;
  return minutes > 0 ? new Date(now + minutes * 60_000) : null;
}

export function readWakeHoldUntil(context: unknown): number | null {
  if (!context || typeof context !== "object") return null;
  const raw = (context as Record<string, unknown>)[WAKE_HOLD_CONTEXT_KEY];
  if (typeof raw !== "string") return null;
  const at = Date.parse(raw);
  return Number.isNaN(at) ? null : at;
}

/** `PAPERCLIP_WAKE_HOLD=off` also releases runs whose hold was saved before the
 * switch. It never ends a usage hold: the usage guard has its own setting. */
function holdReleasedByEnv(context: unknown, env: NodeJS.ProcessEnv): boolean {
  return wakeHoldOffByEnv(env) && (context as Record<string, unknown> | null)?.[WAKE_HOLD_KIND_CONTEXT_KEY] !== "usage";
}

export function isWakeHeld(context: unknown, now = Date.now(), env: NodeJS.ProcessEnv = process.env): boolean {
  if (holdReleasedByEnv(context, env)) return false;
  const until = readWakeHoldUntil(context);
  return until !== null && until > now;
}

/** The hold a queued run waits on now, for display, or null when it is not held. */
export function readActiveWakeHold(context: unknown, now = Date.now(),
  env: NodeJS.ProcessEnv = process.env): { kind: WakeHoldKind; until: string } | null {
  const until = readWakeHoldUntil(context);
  if (until === null || until <= now || holdReleasedByEnv(context, env)) return null;
  const record = context as Record<string, unknown>;
  const saved = record[WAKE_HOLD_KIND_CONTEXT_KEY];
  const kind: WakeHoldKind = saved === "comment" || saved === "background" || saved === "usage"
    ? saved
    : typeof record.wakeReason === "string" && COMMENT_WAKE_REASONS.has(record.wakeReason) ? "comment" : "background";
  // A usage hold re-checks every few minutes; show when the run is expected to start.
  const usageHold = record.usageHold as Record<string, unknown> | null | undefined;
  const expected = kind === "usage" && typeof usageHold?.expectedStartAt === "string" ? Date.parse(usageHold.expectedStartAt) : NaN;
  return { kind, until: new Date(Number.isNaN(expected) ? until : Math.max(until, expected)).toISOString() };
}

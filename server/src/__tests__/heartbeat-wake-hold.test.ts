import { randomUUID } from "node:crypto";
import { and, eq, sql } from "drizzle-orm";
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from "vitest";
import { agents, agentWakeupRequests, authUsers, companies, companyMemberships, createDb, heartbeatRuns, issueComments, issues, issueThreadInteractions } from "@paperclipai/db";
import { getEmbeddedPostgresTestSupport, startEmbeddedPostgresTestDatabase } from "./helpers/embedded-postgres.js";
import { heartbeatService } from "../services/heartbeat.ts";
import { instanceSettingsService } from "../services/instance-settings.ts";
import { runningProcesses } from "../adapters/index.ts";
import { executionProjectionForRun } from "../services/execution-projection.ts";
import { issueRunPresenceService } from "../services/issue-run-presence.ts";
import { agentService } from "../services/agents.ts";
import { readUndispatchedQueuedRuns } from "../services/queued-run-dispatch-liveness.ts";
import { createOwnershipReportState, runOwnershipReconciliationPass } from "../services/recovery/ownership-invariant-report.ts";

const mockAdapterExecute = vi.hoisted(() => vi.fn(async () => ({
  exitCode: 0, signal: null, timedOut: false, errorMessage: null,
  summary: "Wake hold test run.", provider: "test", model: "test-model",
})));

vi.mock("../adapters/index.ts", async () => {
  const actual = await vi.importActual<typeof import("../adapters/index.ts")>("../adapters/index.ts");
  return { ...actual, getServerAdapter: vi.fn(() => ({ supportsLocalAgentJwt: false, execute: mockAdapterExecute })) };
});

const support = await getEmbeddedPostgresTestSupport();
const MINUTE = 60_000;

(support.supported ? describe : describe.skip)("wake hold", () => {
  let db!: ReturnType<typeof createDb>;
  let tempDb: Awaited<ReturnType<typeof startEmbeddedPostgresTestDatabase>> | null = null;
  let heartbeat!: ReturnType<typeof heartbeatService>;

  const envBefore = process.env.PAPERCLIP_WAKE_HOLD;

  beforeAll(async () => {
    process.env.PAPERCLIP_WAKE_HOLD = "on";
    tempDb = await startEmbeddedPostgresTestDatabase("heartbeat-wake-hold-");
    db = createDb(tempDb.connectionString);
    heartbeat = heartbeatService(db);
  }, 30_000);

  afterEach(async () => {
    await heartbeat.drainActiveRunExecutions();
    mockAdapterExecute.mockClear();
    runningProcesses.clear();
    await instanceSettingsService(db).updateGeneral({ holdBackgroundWakes: true, holdCommentWakes: true });
    await db.execute(sql`truncate table ${companies} cascade`);
  });

  afterAll(async () => {
    process.env.PAPERCLIP_WAKE_HOLD = envBefore;
    await tempDb?.cleanup();
  });

  // Moving the clock would expire run leases too, so age the held runs instead.
  async function elapse(f: { agentId: string }, ms: number) {
    await db.execute(sql`update ${heartbeatRuns} set context_snapshot = jsonb_set(context_snapshot, '{wakeHoldUntil}',
      to_jsonb(to_char((((context_snapshot->>'wakeHoldUntil')::timestamptz - make_interval(secs => ${ms / 1000}::double precision))
        at time zone 'UTC'), 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')))
      where agent_id = ${f.agentId} and status = 'queued' and context_snapshot ? 'wakeHoldUntil'`);
  }

  async function seed() {
    const companyId = randomUUID(), agentId = randomUUID(), issueId = randomUUID(), userId = randomUUID();
    await db.insert(authUsers).values({ id: userId, name: "Owner", email: `${userId}@paperclip.test`,
      createdAt: new Date(), updatedAt: new Date() });
    await db.insert(companies).values({ id: companyId, name: "Wake Hold Co", status: "active",
      issuePrefix: `H${companyId.replace(/-/g, "").slice(0, 6).toUpperCase()}`, requireBoardApprovalForNewAgents: false });
    await db.insert(agents).values({ id: agentId, companyId, name: "Hold Agent", role: "engineer", status: "idle",
      adapterType: "codex_local", adapterConfig: {}, permissions: {},
      runtimeConfig: { heartbeat: { enabled: true, intervalSec: 60, wakeOnDemand: true, maxConcurrentRuns: 1 } } });
    await db.insert(companyMemberships).values({ companyId, principalType: "user", principalId: userId,
      status: "active", membershipRole: "owner" });
    await db.insert(issues).values({ id: issueId, companyId, title: "Held task", status: "in_progress",
      assigneeAgentId: agentId, responsibleUserId: userId });
    return { companyId, agentId, issueId, userId };
  }

  async function comment(f: Awaited<ReturnType<typeof seed>>) {
    const commentId = randomUUID();
    await db.insert(issueComments).values({ id: commentId, companyId: f.companyId, issueId: f.issueId,
      authorType: "user", authorUserId: f.userId, body: "Please look again." });
    await heartbeat.wakeup(f.agentId, {
      source: "automation", triggerDetail: "system", reason: "issue_commented",
      payload: { issueId: f.issueId, commentId },
      requestedByActorType: "user", requestedByActorId: f.userId,
      contextSnapshot: { issueId: f.issueId, taskId: f.issueId, commentId, wakeCommentId: commentId,
        wakeReason: "issue_commented", source: "issue.comment" },
    });
    return commentId;
  }

  function monitorWake(f: Awaited<ReturnType<typeof seed>>) {
    return heartbeat.wakeup(f.agentId, {
      source: "automation", triggerDetail: "system", reason: "issue_monitor_due",
      payload: { issueId: f.issueId }, requestedByActorType: "system", requestedByActorId: "issue_monitor",
      contextSnapshot: { issueId: f.issueId, taskId: f.issueId, wakeReason: "issue_monitor_due", source: "issue.monitor" },
    });
  }

  async function dispatch(f: Awaited<ReturnType<typeof seed>>) {
    await heartbeat.resumeQueuedRunsForAgent(f.companyId, f.agentId);
    await heartbeat.drainActiveRunExecutions();
  }

  const runsOf = (agentId: string) => db.select().from(heartbeatRuns).where(eq(heartbeatRuns.agentId, agentId));
  // A finished run can queue a held follow-up (for example a disposition repair); count only started runs.
  const startedRunsOf = async (agentId: string) => (await runsOf(agentId)).filter(run => run.startedAt);

  it("two comments 2 minutes apart cause one run", async () => {
    const f = await seed();
    const first = await comment(f);
    await elapse(f, 2 * MINUTE);
    const second = await comment(f);
    await dispatch(f);

    const held = await runsOf(f.agentId);
    expect(held).toHaveLength(1);
    expect(held[0]).toMatchObject({ status: "queued" });
    expect(held[0].contextSnapshot).toMatchObject({ wakeCommentIds: expect.arrayContaining([first, second]) });
    expect(await db.select({ status: agentWakeupRequests.status }).from(agentWakeupRequests)
      .where(and(eq(agentWakeupRequests.agentId, f.agentId), eq(agentWakeupRequests.runId, held[0].id))))
      .toHaveLength(2);
    expect(mockAdapterExecute).not.toHaveBeenCalled();

    await elapse(f, 3 * MINUTE + 1_000);
    await dispatch(f);
    expect(await startedRunsOf(f.agentId)).toEqual([expect.objectContaining({ id: held[0].id, status: "succeeded" })]);
    expect(mockAdapterExecute).toHaveBeenCalledOnce();
  });

  it("an approval that joins a held comment run ends the hold and starts the run", async () => {
    const f = await seed();
    const first = await comment(f);
    const [before] = await runsOf(f.agentId);
    expect(before.contextSnapshot).toMatchObject({ wakeHoldUntil: expect.any(String) });
    await heartbeat.wakeup(f.agentId, { source: "automation", triggerDetail: "system", reason: "approval_approved",
      payload: { issueId: f.issueId }, requestedByActorType: "user", requestedByActorId: f.userId,
      contextSnapshot: { issueId: f.issueId, taskId: f.issueId, wakeReason: "approval_approved" } });
    await dispatch(f);

    const runs = await startedRunsOf(f.agentId);
    expect(runs).toEqual([expect.objectContaining({ id: before.id, status: "succeeded" })]);
    expect(runs[0].contextSnapshot).toMatchObject({ wakeCommentIds: expect.arrayContaining([first]) });
    expect(runs[0].contextSnapshot).not.toHaveProperty("wakeHoldUntil");
    expect(runs[0].contextSnapshot).not.toHaveProperty("wakeHoldKind");
    expect(mockAdapterExecute).toHaveBeenCalledOnce();
  });

  it("a comment 6 minutes after a run ends causes a second run", async () => {
    const f = await seed();
    await comment(f);
    await elapse(f, 5 * MINUTE + 1_000);
    await dispatch(f);
    expect(mockAdapterExecute).toHaveBeenCalledOnce();

    // The run has ended; six minutes later another comment arrives.
    await db.update(heartbeatRuns).set({ finishedAt: new Date(Date.now() - 6 * MINUTE) })
      .where(eq(heartbeatRuns.agentId, f.agentId));
    const later = await comment(f);
    await dispatch(f);
    expect(mockAdapterExecute).toHaveBeenCalledOnce();
    await elapse(f, 5 * MINUTE + 1_000);
    await dispatch(f);
    const runs = await startedRunsOf(f.agentId);
    expect(runs.find(run => run.status === "succeeded" && (run.contextSnapshot as { wakeCommentIds?: string[] })
      .wakeCommentIds?.includes(later))).toBeTruthy();
    expect(runs).toHaveLength(2);
    expect(runs.every(run => run.status === "succeeded")).toBe(true);
    expect(mockAdapterExecute).toHaveBeenCalledTimes(2);
  });

  it("a background wake waits N minutes", async () => {
    const f = await seed();
    await monitorWake(f);
    await elapse(f, 4 * MINUTE);
    await dispatch(f);
    expect(await runsOf(f.agentId)).toEqual([expect.objectContaining({ status: "queued" })]);
    expect(mockAdapterExecute).not.toHaveBeenCalled();

    await elapse(f, MINUTE + 1_000);
    await dispatch(f);
    expect(await startedRunsOf(f.agentId)).toEqual([expect.objectContaining({ status: "succeeded" })]);
    expect(mockAdapterExecute).toHaveBeenCalledOnce();
  });

  it.each([
    ["an assignment", { source: "assignment", triggerDetail: "system", reason: "issue_assigned" }],
    ["a manual run", { source: "on_demand", triggerDetail: "manual", reason: "issue_commented" }],
    ["an approval", { source: "automation", triggerDetail: "system", reason: "approval_approved" }],
  ] as const)("does not hold %s", async (_name, wake) => {
    const f = await seed();
    await heartbeat.wakeup(f.agentId, { ...wake, payload: { issueId: f.issueId },
      requestedByActorType: "user", requestedByActorId: f.userId,
      contextSnapshot: { issueId: f.issueId, taskId: f.issueId, wakeReason: wake.reason } });
    await heartbeat.drainActiveRunExecutions();
    expect(mockAdapterExecute).toHaveBeenCalledOnce();
  });

  it.each([
    ["holdCommentWakes", (f: Awaited<ReturnType<typeof seed>>) => comment(f)],
    ["holdBackgroundWakes", (f: Awaited<ReturnType<typeof seed>>) => monitorWake(f)],
  ] as const)("starts at once when %s is off", async (setting, wake) => {
    await instanceSettingsService(db).updateGeneral({ [setting]: false });
    const f = await seed();
    await wake(f);
    await heartbeat.drainActiveRunExecutions();
    expect(mockAdapterExecute).toHaveBeenCalled();
  });

  it("starts a comment wake at once when PAPERCLIP_WAKE_HOLD is off", async () => {
    process.env.PAPERCLIP_WAKE_HOLD = "off";
    try {
      const f = await seed();
      await comment(f);
      await heartbeat.drainActiveRunExecutions();
      expect(mockAdapterExecute).toHaveBeenCalled();
    } finally {
      process.env.PAPERCLIP_WAKE_HOLD = "on";
    }
  });

  it.each([
    ["comment", (f: Awaited<ReturnType<typeof seed>>) => comment(f)],
    ["background", (f: Awaited<ReturnType<typeof seed>>) => monitorWake(f)],
  ] as const)("shows a %s hold and its end time on the waiting run", async (kind, wake) => {
    const f = await seed();
    await wake(f);
    const [held] = await runsOf(f.agentId);
    const until = new Date(String(held.contextSnapshot?.wakeHoldUntil)).toISOString();

    expect(await executionProjectionForRun(db, f.companyId, held.id)).toMatchObject({
      phase: "queued", cause: "wake_hold", wakeHold: { kind, until } });

    // A later wake of either kind joins the run and keeps the hold it is in.
    await elapse(f, MINUTE);
    await comment(f);
    await monitorWake(f);
    const [joined] = await runsOf(f.agentId);
    expect(joined.id).toBe(held.id);
    const joinedUntil = new Date(String(joined.contextSnapshot?.wakeHoldUntil)).toISOString();
    expect(await executionProjectionForRun(db, f.companyId, held.id)).toMatchObject({
      cause: "wake_hold", wakeHold: { kind, until: joinedUntil } });

    // Once the hold is over, the run no longer shows it.
    await elapse(f, 5 * MINUTE);
    const after = await executionProjectionForRun(db, f.companyId, held.id);
    expect(after?.cause).not.toBe("wake_hold");
    expect(after?.wakeHold ?? null).toBeNull();
  });

  // The task header and chat pill read live runs through the preloaded
  // projection, not executionProjectionForRun; it must carry the hold too.
  it.each([
    ["comment", (f: Awaited<ReturnType<typeof seed>>) => comment(f)],
    ["background", (f: Awaited<ReturnType<typeof seed>>) => monitorWake(f)],
  ] as const)("shows a %s hold on the task's live runs", async (kind, wake) => {
    const f = await seed();
    await wake(f);
    const [held] = await runsOf(f.agentId);
    const until = new Date(String(held.contextSnapshot?.wakeHoldUntil)).toISOString();
    const presence = issueRunPresenceService(db, { heartbeat, getAgentIdentityById: (id) => agentService(db).getIdentityById(id) });
    const live = await presence.liveRuns({ id: f.issueId, companyId: f.companyId, status: "in_progress", assigneeAgentId: f.agentId });
    expect(live.find((run) => run.id === held.id)?.execution).toMatchObject({
      phase: "queued", cause: "wake_hold", wakeHold: { kind, until } });
  });

  // MAC-1074: in review, no review participant guards the latest run, so the
  // answered card's continuation sweep retried the cancelled run.
  it.each(["in_progress", "in_review"] as const)("a user cancel of a held question-answer run on an %s task queues no retry, and a later comment still starts a run", async (status) => {
    const f = await seed();
    await db.update(issues).set({ status }).where(eq(issues.id, f.issueId));
    // The answer is older than the continuation sweep's 2-minute grace.
    const [interaction] = await db.insert(issueThreadInteractions).values({ companyId: f.companyId, issueId: f.issueId,
      createdByAgentId: f.agentId, kind: "ask_user_questions", status: "answered", title: "Which way?",
      resolvedByUserId: f.userId, resolvedAt: new Date(Date.now() - 3 * MINUTE),
      payload: { version: 1, questions: [{ id: "q", prompt: "Which way?", selectionMode: "single", options: [{ id: "a", label: "A" }] }] },
      result: { version: 1, answers: [{ questionId: "q", optionIds: ["a"] }] } }).returning();
    await heartbeat.wakeup(f.agentId, {
      source: "automation", triggerDetail: "system", reason: "issue_commented",
      payload: { issueId: f.issueId, interactionId: interaction.id },
      requestedByActorType: "user", requestedByActorId: f.userId,
      contextSnapshot: { issueId: f.issueId, taskId: f.issueId, taskKey: f.issueId, wakeReason: "issue_commented",
        source: "issue.interaction.respond", mutation: "interaction", interactionId: interaction.id,
        interactionKind: "ask_user_questions", interactionStatus: "answered" },
    });
    const [held] = await runsOf(f.agentId);
    expect(held).toMatchObject({ status: "queued", contextSnapshot: expect.objectContaining({ wakeHoldUntil: expect.any(String) }) });
    expect(await heartbeat.cancelRun(held.id, "Cancelled by a board operator", {
      resultJson: { cancelledByActorType: "user", cancelledByUserId: f.userId },
    })).toMatchObject({ status: "cancelled" });
    await heartbeat.drainActiveRunExecutions();
    await heartbeat.reconcileStrandedAssignedIssues({ companyId: f.companyId });
    await heartbeat.checkAssignedWorkInvariant({ companyId: f.companyId, issueId: f.issueId });
    await heartbeat.drainActiveRunExecutions();
    expect(await runsOf(f.agentId)).toEqual([expect.objectContaining({ id: held.id, status: "cancelled" })]);
    expect(mockAdapterExecute).not.toHaveBeenCalled();

    const later = await comment(f);
    await elapse(f, 5 * MINUTE + 1_000);
    await dispatch(f);
    expect(await startedRunsOf(f.agentId)).toEqual([expect.objectContaining({ status: "succeeded",
      contextSnapshot: expect.objectContaining({ wakeCommentIds: expect.arrayContaining([later]) }) })]);
    expect(mockAdapterExecute).toHaveBeenCalledOnce();
  });

  it("starts a run held before PAPERCLIP_WAKE_HOLD was turned off", async () => {
    const f = await seed();
    await comment(f);
    const [held] = await runsOf(f.agentId);
    const holdUntil = async () => (await readUndispatchedQueuedRuns(db, { companyId: f.companyId })).runs
      .find(run => run.runId === held.id)?.holdUntil;
    expect(await holdUntil()).toEqual(expect.any(Date));
    expect((await executionProjectionForRun(db, f.companyId, held.id))?.cause).toBe("wake_hold");
    process.env.PAPERCLIP_WAKE_HOLD = "off";
    try {
      expect(await holdUntil()).toBeNull();
      expect((await executionProjectionForRun(db, f.companyId, held.id))?.cause).not.toBe("wake_hold");
      await dispatch(f);
      expect(await startedRunsOf(f.agentId)).toEqual(expect.arrayContaining([
        expect.objectContaining({ id: held.id, status: "succeeded" })]));
    } finally {
      process.env.PAPERCLIP_WAKE_HOLD = "on";
    }
  });

  it("saves no hold fields on a wake that is deferred behind a running run", async () => {
    const f = await seed();
    process.env.PAPERCLIP_WAKE_HOLD = "off";
    let deferred: Array<typeof agentWakeupRequests.$inferSelect> = [];
    try {
      mockAdapterExecute.mockImplementationOnce(async () => {
        await comment(f);
        deferred = await db.select().from(agentWakeupRequests).where(and(
          eq(agentWakeupRequests.agentId, f.agentId), eq(agentWakeupRequests.status, "deferred_issue_execution")));
        return { exitCode: 0, signal: null, timedOut: false, errorMessage: null,
          summary: "Wake hold test run.", provider: "test", model: "test-model" };
      });
      await monitorWake(f);
      await dispatch(f);
    } finally {
      process.env.PAPERCLIP_WAKE_HOLD = "on";
    }
    expect(deferred).toHaveLength(1);
    expect(JSON.stringify(deferred[0].payload)).not.toMatch(/wakeHold|usageHold/);
  });

  it("does not report a held run as undispatched until its hold has been over for the grace time", async () => {
    const f = await seed();
    await comment(f);
    const [held] = await runsOf(f.agentId);
    // Queued 6 minutes ago, its hold ended 1 minute ago: still inside the dispatch grace.
    await db.update(heartbeatRuns).set({ createdAt: new Date(Date.now() - 6 * MINUTE) }).where(eq(heartbeatRuns.id, held.id));
    await elapse(f, 4 * MINUTE + 1 * MINUTE);
    const report = await runOwnershipReconciliationPass(db, { state: createOwnershipReportState(), record: false });
    expect(report.violations.filter(v => v.kind === "queued_run" && v.runId === held.id)).toEqual([]);
    expect(report.nextDueAt?.getTime()).toBeGreaterThan(Date.now());
  });
});

import { randomUUID } from "node:crypto";
import { createServer, type Server } from "node:http";
import type { AddressInfo } from "node:net";
import { eq, sql } from "drizzle-orm";
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { agents, authUsers, companies, companyMemberships, createDb, heartbeatRuns, issueComments, issues } from "@paperclipai/db";
import { getEmbeddedPostgresTestSupport, startEmbeddedPostgresTestDatabase } from "./helpers/embedded-postgres.js";
import { heartbeatService } from "../services/heartbeat.ts";
import { instanceSettingsService } from "../services/instance-settings.ts";
import { runningProcesses } from "../adapters/index.ts";
import { readUndispatchedQueuedRuns } from "../services/queued-run-dispatch-liveness.ts";
import { executionProjectionForRun } from "../services/execution-projection.ts";

const mockAdapterExecute = vi.hoisted(() => vi.fn(async () => ({
  exitCode: 0, signal: null, timedOut: false, errorMessage: null,
  summary: "Usage guard test run.", provider: "test", model: "test-model",
})));

vi.mock("../adapters/index.ts", async () => {
  const actual = await vi.importActual<typeof import("../adapters/index.ts")>("../adapters/index.ts");
  return { ...actual, getServerAdapter: vi.fn(() => ({ supportsLocalAgentJwt: false, execute: mockAdapterExecute })) };
});

const support = await getEmbeddedPostgresTestSupport();
const MINUTE = 60_000;

type Usage = { fiveHour: number; weekly: number; generatedAgoMs?: number; status?: number };

(support.supported ? describe : describe.skip)("usage guard", () => {
  let db!: ReturnType<typeof createDb>;
  let tempDb: Awaited<ReturnType<typeof startEmbeddedPostgresTestDatabase>> | null = null;
  let heartbeat!: ReturnType<typeof heartbeatService>;
  let server!: Server;
  let baseUrl = "";
  // The fake usage endpoint: each path serves its own figure, so a new path
  // is a fresh read past the guard's one-minute cache.
  const figures = new Map<string, Usage>();
  const fiveHourResetsAt = new Date(Date.now() + 2 * 60 * MINUTE).toISOString();
  const weeklyResetsAt = new Date(Date.now() + 3 * 24 * 60 * MINUTE).toISOString();

  beforeAll(async () => {
    tempDb = await startEmbeddedPostgresTestDatabase("heartbeat-usage-guard-");
    db = createDb(tempDb.connectionString);
    server = createServer((req, res) => {
      const usage = figures.get(req.url ?? "");
      if (!usage || usage.status) {
        res.writeHead(usage?.status ?? 404).end();
        return;
      }
      res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({
        generatedAt: new Date(Date.now() - (usage.generatedAgoMs ?? 0)).toISOString(),
        fiveHour: { usedPct: usage.fiveHour, usedUsd: 1, capacityUsd: 2, resetsAt: fiveHourResetsAt },
        weekly: { usedPct: usage.weekly, usedUsd: 1, capacityUsd: 2, resetsAt: weeklyResetsAt },
        providers: [],
      }));
    });
    await new Promise<void>(resolve => server.listen(0, "127.0.0.1", resolve));
    baseUrl = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  }, 30_000);

  beforeEach(async () => {
    heartbeat = heartbeatService(db);
    // The short wake hold is a separate feature; keep it out of the way.
    await instanceSettingsService(db).updateGeneral({ holdBackgroundWakes: false, holdCommentWakes: false });
  });

  afterEach(async () => {
    await heartbeat.drainActiveRunExecutions();
    mockAdapterExecute.mockClear();
    runningProcesses.clear();
    figures.clear();
    await instanceSettingsService(db).updateGeneral({ holdBackgroundWakes: true, holdCommentWakes: true,
      usageGuard: { enabled: false, endpointUrl: null, backgroundPct: 80, agentPct: 90 } });
    await db.execute(sql`truncate table ${companies} cascade`);
  });

  afterAll(async () => {
    await new Promise(resolve => server.close(resolve));
    await tempDb?.cleanup();
  });

  async function serveUsage(usage: Usage, options: { enabled?: boolean } = {}) {
    const path = `/usage/${randomUUID()}`;
    figures.set(path, usage);
    await instanceSettingsService(db).updateGeneral({ usageGuard: { enabled: options.enabled ?? true,
      endpointUrl: `${baseUrl}${path}`, backgroundPct: 80, agentPct: 90 } });
  }

  async function seed(options: { routine?: boolean } = {}) {
    const companyId = randomUUID(), agentId = randomUUID(), userId = randomUUID();
    const parentId = randomUUID(), issueId = randomUUID();
    await db.insert(authUsers).values({ id: userId, name: "Owner", email: `${userId}@paperclip.test`,
      createdAt: new Date(), updatedAt: new Date() });
    await db.insert(companies).values({ id: companyId, name: "Usage Guard Co", status: "active",
      issuePrefix: `U${companyId.replace(/-/g, "").slice(0, 6).toUpperCase()}`, requireBoardApprovalForNewAgents: false });
    await db.insert(agents).values({ id: agentId, companyId, name: "Guard Agent", role: "engineer", status: "idle",
      adapterType: "codex_local", adapterConfig: {}, permissions: {},
      runtimeConfig: { heartbeat: { enabled: true, intervalSec: 60, wakeOnDemand: true, maxConcurrentRuns: 1 } } });
    await db.insert(companyMemberships).values({ companyId, principalType: "user", principalId: userId,
      status: "active", membershipRole: "owner" });
    // A routine's task has a sub-task; the run is on the sub-task.
    await db.insert(issues).values({ id: parentId, companyId, title: "Parent task", status: "in_progress",
      originKind: options.routine ? "routine_execution" : "manual", responsibleUserId: userId });
    await db.insert(issues).values({ id: issueId, companyId, parentId, title: "Guarded task", status: "in_progress",
      assigneeAgentId: agentId, responsibleUserId: userId });
    return { companyId, agentId, issueId, userId };
  }
  type Fixture = Awaited<ReturnType<typeof seed>>;

  // An agent's own wake: neither the owner's nor a routine's.
  function monitorWake(f: Fixture) {
    return heartbeat.wakeup(f.agentId, {
      source: "automation", triggerDetail: "system", reason: "issue_monitor_due",
      payload: { issueId: f.issueId }, requestedByActorType: "system", requestedByActorId: "issue_monitor",
      contextSnapshot: { issueId: f.issueId, taskId: f.issueId, wakeReason: "issue_monitor_due", source: "issue.monitor" },
    });
  }

  async function ownerComment(f: Fixture) {
    const commentId = randomUUID();
    await db.insert(issueComments).values({ id: commentId, companyId: f.companyId, issueId: f.issueId,
      authorType: "user", authorUserId: f.userId, body: "Please look again." });
    await heartbeat.wakeup(f.agentId, {
      source: "automation", triggerDetail: "system", reason: "issue_commented",
      payload: { issueId: f.issueId, commentId }, requestedByActorType: "user", requestedByActorId: f.userId,
      contextSnapshot: { issueId: f.issueId, taskId: f.issueId, commentId, wakeCommentId: commentId,
        wakeReason: "issue_commented", source: "issue.comment" },
    });
  }

  async function dispatch(f: Fixture) {
    await heartbeat.resumeQueuedRunsForAgent(f.companyId, f.agentId);
    await heartbeat.drainActiveRunExecutions();
  }

  // Moving the clock would expire run leases too, so end the hold instead.
  async function endHold(f: Fixture) {
    await db.execute(sql`update ${heartbeatRuns} set context_snapshot = jsonb_set(context_snapshot, '{wakeHoldUntil}',
      to_jsonb(to_char(((now() - interval '1 second') at time zone 'UTC'), 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"')))
      where agent_id = ${f.agentId} and status = 'queued' and context_snapshot->>'wakeHoldKind' = 'usage'`);
  }

  const runsOf = (agentId: string) => db.select().from(heartbeatRuns).where(eq(heartbeatRuns.agentId, agentId));
  // A finished run can queue a follow-up (for example a disposition repair); count only started runs.
  const startedRunsOf = async (agentId: string) => (await runsOf(agentId)).filter(run => run.startedAt);
  async function expectStarted(f: Fixture) {
    expect(mockAdapterExecute).toHaveBeenCalled();
    expect((await startedRunsOf(f.agentId)).length).toBeGreaterThan(0);
  }

  async function expectHeld(f: Fixture, hold: Record<string, unknown>) {
    await dispatch(f);
    expect(mockAdapterExecute).not.toHaveBeenCalled();
    const runs = await runsOf(f.agentId);
    expect(runs).toHaveLength(1);
    const [run] = runs;
    expect(run).toMatchObject({ status: "queued", startedAt: null });
    expect(run.contextSnapshot).toMatchObject({ wakeHoldKind: "usage", usageHold: hold });
    return run;
  }

  it("is off by default: a run starts at 99% usage", async () => {
    await serveUsage({ fiveHour: 99, weekly: 99 }, { enabled: false });
    const f = await seed();
    await monitorWake(f);
    await dispatch(f);
    await expectStarted(f);
  });

  it("holds a background run from 80% and shows when it should start", async () => {
    await serveUsage({ fiveHour: 85, weekly: 10 });
    const f = await seed({ routine: true });
    await monitorWake(f);
    const run = await expectHeld(f, { lane: "background", window: "fiveHour", usedPct: 85, threshold: 80,
      expectedStartAt: fiveHourResetsAt });
    expect(await executionProjectionForRun(db, f.companyId, run.id)).toMatchObject({
      phase: "queued", cause: "wake_hold", wakeHold: { kind: "usage", until: fiveHourResetsAt } });
  });

  it("lets agent work start at 85% but holds it from 90%", async () => {
    await serveUsage({ fiveHour: 85, weekly: 10 });
    const first = await seed();
    await monitorWake(first);
    await dispatch(first);
    await expectStarted(first);
    mockAdapterExecute.mockClear();

    await serveUsage({ fiveHour: 92, weekly: 10 });
    const second = await seed();
    await monitorWake(second);
    await expectHeld(second, { lane: "agent", window: "fiveHour", threshold: 90 });
  });

  it("never holds the owner's run, nor an owner comment that joins a held run", async () => {
    await serveUsage({ fiveHour: 99, weekly: 99 });
    const f = await seed();
    await heartbeat.wakeup(f.agentId, { source: "on_demand", triggerDetail: "manual", reason: "issue_commented",
      payload: { issueId: f.issueId }, requestedByActorType: "user", requestedByActorId: f.userId,
      contextSnapshot: { issueId: f.issueId, taskId: f.issueId, wakeReason: "issue_commented" } });
    await dispatch(f);
    await expectStarted(f);
    mockAdapterExecute.mockClear();

    const g = await seed();
    await monitorWake(g);
    await expectHeld(g, { lane: "agent" });
    await ownerComment(g);
    await dispatch(g);
    await expectStarted(g);
  });

  it("keeps a usage hold when PAPERCLIP_WAKE_HOLD is off", async () => {
    expect(process.env.PAPERCLIP_WAKE_HOLD).toBe("off");
    await serveUsage({ fiveHour: 95, weekly: 10 });
    const f = await seed();
    await monitorWake(f);
    const held = await expectHeld(f, { lane: "agent" });
    const { runs } = await readUndispatchedQueuedRuns(db, { companyId: f.companyId });
    expect(runs.find(run => run.runId === held.id)?.holdUntil).toEqual(new Date(String(held.contextSnapshot?.wakeHoldUntil)));
    // A new dispatch skips the held run: it does not claim it and hold it again.
    await dispatch(f);
    expect((await runsOf(f.agentId))[0].updatedAt).toEqual(held.updatedAt);
  });

  it("holds on the weekly figure alone, until the weekly reset", async () => {
    await serveUsage({ fiveHour: 10, weekly: 95 });
    const f = await seed();
    await monitorWake(f);
    await expectHeld(f, { lane: "agent", window: "weekly", usedPct: 95, expectedStartAt: weeklyResetsAt });
  });

  it("starts a held run on its own once usage drops back under the line", async () => {
    await serveUsage({ fiveHour: 95, weekly: 10 });
    const f = await seed();
    await monitorWake(f);
    const held = await expectHeld(f, { lane: "agent" });
    const until = Date.parse(String(held.contextSnapshot?.wakeHoldUntil));
    expect(until).toBeLessThanOrEqual(Date.now() + 5 * MINUTE);

    // Still over the line when the hold ends: held again, not failed.
    await endHold(f);
    await serveUsage({ fiveHour: 95, weekly: 10 });
    await expectHeld(f, { lane: "agent" });

    await endHold(f);
    await serveUsage({ fiveHour: 40, weekly: 10 });
    await dispatch(f);
    expect(await startedRunsOf(f.agentId)).toContainEqual(expect.objectContaining({ id: held.id, status: "succeeded" }));
  });

  it.each([
    ["unreachable", { fiveHour: 99, weekly: 99, status: 503 }],
    ["stale", { fiveHour: 99, weekly: 99, generatedAgoMs: 11 * MINUTE }],
  ] as const)("starts runs when the endpoint is %s", async (_name, usage) => {
    await serveUsage(usage);
    const f = await seed({ routine: true });
    await monitorWake(f);
    await dispatch(f);
    await expectStarted(f);
  });
});

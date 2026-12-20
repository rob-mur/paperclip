import { randomBytes, randomUUID } from "node:crypto";
import { agentWakeupRequests, agents, authUsers, companies, companyMemberships, createDb, heartbeatRuns, issues, type Db } from "@paperclipai/db";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { getEmbeddedPostgresTestSupport, startEmbeddedPostgresTestDatabase } from "./helpers/embedded-postgres.js";
import { resolveInstructionActor } from "../services/agent-instruction-authorization.js";
import { readChatControlRecoveryStop } from "../services/chat-control-recovery-stop.js";
import { initializeRunIdentity } from "../services/run-identity.js";
import { boundRunIssueId, runTaskContextColumn } from "../services/run-task-binding.js";

const support = await getEmbeddedPostgresTestSupport();
describe.skipIf(!support.supported)("run authority read projections", () => {
  let database: Awaited<ReturnType<typeof startEmbeddedPostgresTestDatabase>>;
  let db: Db;
  beforeAll(async () => {
    database = await startEmbeddedPostgresTestDatabase("run-authority-read-");
    db = createDb(database.connectionString);
  }, 60_000);
  afterAll(async () => { await db?.$client.end(); await database?.cleanup(); });

  async function fixture() {
    const companyId = randomUUID(), agentId = randomUUID(), issueId = randomUUID(), userId = randomUUID();
    await db.insert(companies).values({ id: companyId, name: "Read fixture", issuePrefix: companyId.slice(0, 8) });
    await db.insert(agents).values({ id: agentId, companyId, name: "Read agent", adapterType: "process" });
    await db.insert(issues).values({ id: issueId, companyId, title: "Read task" });
    await db.insert(authUsers).values({ id: userId, name: "Fixture", email: `${userId}@example.invalid`, createdAt: new Date(), updatedAt: new Date() });
    await db.insert(companyMemberships).values({ companyId, principalType: "user", principalId: userId, status: "active" });
    const payload = randomBytes(128 * 1024).toString("base64");
    const [run] = await db.insert(heartbeatRuns).values({ companyId, agentId, status: "running", responsibleUserId: userId,
      contextSnapshot: { issueId, prompt: payload }, runnerProfileJson: { instructions: payload }, stdoutExcerpt: payload,
    }).returning();
    return { companyId, agentId, issueId, userId, run };
  }

  function recordRunReads() {
    const reads: unknown[][] = [];
    const recorded = new Proxy(db, { get(target, key) {
      if (key !== "select") return Reflect.get(target, key);
      return (...fields: Parameters<Db["select"]>) => {
        const builder = target.select(...fields), from = builder.from.bind(builder);
        builder.from = ((...args: Parameters<typeof from>) => {
          const query = from(...args);
          if (args[0] === heartbeatRuns) {
            const execute = query.execute.bind(query);
            query.execute = async (...executeArgs: Parameters<typeof execute>) => {
              const rows = await execute(...executeArgs); reads.push(rows); return rows;
            };
          }
          return query;
        }) as typeof builder.from;
        return builder;
      };
    }});
    return { recorded, reads };
  }

  it("checks ancestry with small responses and still rejects task, agent, and company mismatches", async () => {
    const f = await fixture(), { recorded, reads } = recordRunReads();
    const scope = { companyId: f.companyId, agentId: f.agentId, issueId: f.issueId, sourceRunId: f.run.id };
    expect(await readChatControlRecoveryStop(recorded, scope)).toEqual({ kind: "clear" });
    for (const field of ["companyId", "agentId", "issueId"] as const) {
      expect(await readChatControlRecoveryStop(recorded, { ...scope, [field]: randomUUID() })).toEqual({ kind: "unresolved" });
    }
    expect(reads).toHaveLength(4);
    expect(Buffer.byteLength(JSON.stringify(reads))).toBeLessThan(2048);
    expect((await db.select().from(heartbeatRuns).where(eq(heartbeatRuns.id, f.run.id)))[0]).toEqual(f.run);
  });

  it("refreshes instruction identity and membership without loading execution payloads", async () => {
    const f = await fixture();
    await initializeRunIdentity(db, { companyId: f.companyId, runId: f.run.id, issueId: f.issueId, responsibleUserId: f.userId, messageIds: [], cause: "fixture" });
    const { recorded, reads } = recordRunReads();
    const actor = { type: "agent" as const, source: "agent_jwt" as const, companyId: f.companyId, agentId: f.agentId, runId: f.run.id };
    expect(await resolveInstructionActor(recorded, actor)).toMatchObject({ onBehalfOfUserId: f.userId });
    await db.update(companyMemberships).set({ status: "suspended" }).where(eq(companyMemberships.principalId, f.userId));
    await expect(resolveInstructionActor(recorded, actor)).rejects.toThrow(/responsible user is unavailable/);
    await expect(resolveInstructionActor(recorded, { ...actor, agentId: randomUUID() })).rejects.toThrow(/does not match/);
    expect(Buffer.byteLength(JSON.stringify(reads))).toBeLessThan(1024);
  });

  it.each([null, [], "scalar", 42, { issueId: false, taskId: 3 }, { issueId: "", taskId: "fallback" }].map(context => ({ context })))("preserves typed task binding for $context", async ({ context }) => {
    const f = await fixture();
    await db.update(heartbeatRuns).set({ contextSnapshot: context as Record<string, unknown> | null }).where(eq(heartbeatRuns.id, f.run.id));
    const [selected] = await db.select({ contextSnapshot: runTaskContextColumn }).from(heartbeatRuns).where(eq(heartbeatRuns.id, f.run.id));
    expect(boundRunIssueId(selected)).toBe(boundRunIssueId({ contextSnapshot: context as Record<string, unknown> | null }));
    expect(selected.contextSnapshot.issueId).toEqual((context as Record<string, unknown> | null)?.issueId ?? null);
    expect(selected.contextSnapshot.taskId).toEqual((context as Record<string, unknown> | null)?.taskId ?? null);
  });

  it("keeps native task precedence and complete stored context during identity activation", async () => {
    const f = await fixture();
    await db.update(heartbeatRuns).set({ nativeIssueId: f.issueId, contextSnapshot: { ...f.run.contextSnapshot, issueId: randomUUID() } }).where(eq(heartbeatRuns.id, f.run.id));
    const identity = await initializeRunIdentity(db, { companyId: f.companyId, runId: f.run.id, responsibleUserId: f.userId, cause: "fixture" });
    const [issue] = await db.select().from(issues).where(eq(issues.id, f.issueId));
    expect(issue.continuationIdentityContextId).toBe(identity.id);
    expect((await db.select().from(heartbeatRuns).where(eq(heartbeatRuns.id, f.run.id)))[0].contextSnapshot?.prompt).toBe(f.run.contextSnapshot?.prompt);
  });

  it.each([42, false, {}, ["invalid"], "not-a-uuid"].map(issueId => ({ issueId })))("rejects malformed legacy identity $issueId even with a native task", async ({ issueId }) => {
    const f = await fixture();
    await db.update(heartbeatRuns).set({ nativeIssueId: f.issueId, contextSnapshot: { issueId } }).where(eq(heartbeatRuns.id, f.run.id));
    await expect(initializeRunIdentity(db, { companyId: f.companyId, runId: f.run.id, responsibleUserId: f.userId, cause: "fixture" })).rejects.toThrow(/Run task identity is invalid/);
    const [stored] = await db.select({ identity: heartbeatRuns.activeIdentityContextId }).from(heartbeatRuns).where(eq(heartbeatRuns.id, f.run.id));
    expect(stored.identity).toBeNull();
  });

  // MAC-1138: a run that waited about two hours for a free environment slot was
  // retried 64 times. Each retry used one ancestry hop, the walk ran out of hops,
  // and the claim left the queued run waiting for ever.
  describe("chat control recovery proof across a workspace wait", () => {
    async function seedTask() {
      const companyId = randomUUID(), agentId = randomUUID(), issueId = randomUUID();
      await db.insert(companies).values({ id: companyId, name: "Wait chain", issuePrefix: `W${companyId.replaceAll("-", "").slice(0, 8)}` });
      await db.insert(agents).values({ id: agentId, companyId, name: "Worker", role: "engineer", adapterType: "claude_local", status: "idle" });
      await db.insert(issues).values({ id: issueId, companyId, title: "Long wait", status: "in_progress", assigneeAgentId: agentId });
      return { companyId, agentId, issueId };
    }

    type Task = Awaited<ReturnType<typeof seedTask>>;
    async function insertRun(t: Task, input: { createdAt: Date; retryOfRunId?: string; retryReason?: string;
      wake: { source: string; reason: string; actorType: string; actorId?: string } }) {
      const runId = randomUUID(), wakeId = randomUUID();
      await db.insert(agentWakeupRequests).values({ id: wakeId, companyId: t.companyId, agentId: t.agentId,
        source: input.wake.source, reason: input.wake.reason, requestedByActorType: input.wake.actorType,
        requestedByActorId: input.wake.actorId ?? null, payload: { issueId: t.issueId }, status: "finished", runId });
      await db.insert(heartbeatRuns).values({ id: runId, companyId: t.companyId, agentId: t.agentId,
        status: "cancelled", wakeupRequestId: wakeId, retryOfRunId: input.retryOfRunId ?? null,
        scheduledRetryReason: input.retryReason ?? null, contextSnapshot: { issueId: t.issueId }, createdAt: input.createdAt });
      return runId;
    }

    // A person's assignment starts the task; then `retries` automatic retries
    // follow, each pointing at the one before.
    async function seedRetryChain(t: Task, retries: number, retryReason: string) {
      const start = Date.UTC(2026, 11, 12, 21, 0);
      let runId = await insertRun(t, { createdAt: new Date(start),
        wake: { source: "assignment", reason: "issue_assigned", actorType: "user", actorId: "board" } });
      for (let attempt = 1; attempt <= retries; attempt++) {
        runId = await insertRun(t, { createdAt: new Date(start + attempt * 120_000), retryOfRunId: runId, retryReason,
          wake: { source: "automation", reason: `${retryReason}_retry`, actorType: "system" } });
      }
      return { tailRunId: runId, endsAt: start + retries * 120_000 };
    }

    it("clears a run that waited for a free slot through more retries than the ancestry limit", async () => {
      const t = await seedTask();
      const { tailRunId } = await seedRetryChain(t, 70, "workspace_busy");
      await expect(readChatControlRecoveryStop(db, { ...t, sourceRunId: tailRunId })).resolves.toEqual({ kind: "clear" });
    });

    it("clears a later continuation wake whose previous run is the end of a long wait", async () => {
      const t = await seedTask();
      const { endsAt } = await seedRetryChain(t, 70, "workspace_busy");
      const continuation = await insertRun(t, { createdAt: new Date(endsAt + 3_600_000),
        wake: { source: "automation", reason: "issue_continuation_needed", actorType: "system" } });
      await expect(readChatControlRecoveryStop(db, { ...t, sourceRunId: continuation })).resolves.toEqual({ kind: "clear" });
    });

    it("still fails closed when other automatic retries go past the ancestry limit", async () => {
      const t = await seedTask();
      const { tailRunId } = await seedRetryChain(t, 70, "process_lost");
      await expect(readChatControlRecoveryStop(db, { ...t, sourceRunId: tailRunId })).resolves.toEqual({ kind: "unresolved", exhausted: true });
    });

    // MAC-1156, second route on upstream #25015: the assigned-work sweep kept
    // continuing one task about every 15 minutes. After 64 automatic
    // continuations in a row the walk ran out of hops and the next one stayed
    // queued for 2.5 days.
    async function seedContinuationChain(t: Task, continuations: number, actorIdAt?: { index: number; actorId: string }) {
      const start = Date.UTC(2026, 11, 14, 9, 0);
      let runId = await insertRun(t, { createdAt: new Date(start),
        wake: { source: "assignment", reason: "issue_assigned", actorType: "user", actorId: "board" } });
      for (let index = 1; index <= continuations; index++) {
        runId = await insertRun(t, { createdAt: new Date(start + index * 900_000),
          wake: { source: "automation", reason: "issue_continuation_needed", actorType: "system",
            actorId: actorIdAt?.index === index ? actorIdAt.actorId : undefined } });
      }
      return runId;
    }

    it("clears a continuation after more automatic continuations in a row than the ancestry limit", async () => {
      const t = await seedTask();
      const tailRunId = await seedContinuationChain(t, 70);
      await expect(readChatControlRecoveryStop(db, { ...t, sourceRunId: tailRunId })).resolves.toEqual({ kind: "clear" });
    });

    it("still fails closed on an unverifiable run inside a long continuation chain", async () => {
      const t = await seedTask();
      const tailRunId = await seedContinuationChain(t, 70, { index: 5, actorId: "native-status-wake-dispatch:not-a-uuid" });
      await expect(readChatControlRecoveryStop(db, { ...t, sourceRunId: tailRunId })).resolves.toEqual({ kind: "unresolved" });
    });
  });
});

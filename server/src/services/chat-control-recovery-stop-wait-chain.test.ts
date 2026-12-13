import { randomUUID } from "node:crypto";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { agentWakeupRequests, agents, applyPendingMigrations, companies, createDb, heartbeatRuns, issues } from "@paperclipai/db";
import { getEmbeddedPostgresTestSupport, startEmbeddedPostgresTestDatabase } from "../__tests__/helpers/embedded-postgres.js";
import { resolveExternalTestDatabaseUrl } from "../__tests__/helpers/external-test-database.js";
import { readChatControlRecoveryStop } from "./chat-control-recovery-stop.js";

// MAC-1138: a run that waited about two hours for a free environment slot was
// retried 64 times. Each retry used one ancestry hop, the walk ran out of hops,
// and the claim left the queued run waiting for ever.
const externalUrl = resolveExternalTestDatabaseUrl("PAPERCLIP_WAIT_CHAIN_TEST_DATABASE_URL");
const support = externalUrl ? { supported: true } : await getEmbeddedPostgresTestSupport();
(support.supported ? describe : describe.skip)("chat control recovery proof across a workspace wait", () => {
  let database: Awaited<ReturnType<typeof startEmbeddedPostgresTestDatabase>>;
  let db: ReturnType<typeof createDb>;
  beforeAll(async () => {
    if (externalUrl) {
      await applyPendingMigrations(externalUrl);
      database = { connectionString: externalUrl, cleanup: async () => {} };
    } else database = await startEmbeddedPostgresTestDatabase("chat-control-wait-chain-");
    db = createDb(database.connectionString);
  }, 90_000);
  afterAll(async () => { await db?.$client.end(); await database?.cleanup(); });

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
    await expect(readChatControlRecoveryStop(db, { ...t, sourceRunId: tailRunId })).resolves.toEqual({ kind: "unresolved" });
  });
});

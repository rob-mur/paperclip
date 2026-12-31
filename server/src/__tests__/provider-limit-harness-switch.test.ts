import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { agents, companies, createDb, heartbeatRuns } from "@paperclipai/db";
import { agentService } from "../services/agents.js";
import { recoveryPostgresSupport, startRecoveryPostgres } from "./helpers/recovery-postgres.js";

const describePostgres = recoveryPostgresSupport.supported ? describe : describe.skip;
if (!recoveryPostgresSupport.supported) console.warn(`Skipping provider limit harness switch tests: ${recoveryPostgresSupport.reason}`);

/**
 * On the host's own sign-in the saved AI connection stays empty when an agent
 * changes harness, but the account behind it changes.
 */
describePostgres("runs parked on a provider limit when the agent changes harness", () => {
  let temporary: Awaited<ReturnType<typeof startRecoveryPostgres>>;
  let db: ReturnType<typeof createDb>;

  beforeAll(async () => {
    temporary = await startRecoveryPostgres("provider-limit-harness-switch-");
    db = createDb(temporary.connectionString);
  }, 60_000);

  afterAll(async () => {
    await db?.$client.end({ timeout: 0 });
    await temporary?.cleanup();
  });

  /** A Codex agent on the host's sign-in, with one run waiting for the Codex reset. */
  async function parkedOnCodexLimit() {
    const companyId = randomUUID(), agentId = randomUUID();
    const resetAt = new Date(Date.now() + 3 * 60 * 60_000);
    await db.insert(companies).values({ id: companyId, name: "Harness switch fixture", issuePrefix: `S${companyId.slice(0, 6)}` });
    await db.insert(agents).values({ id: agentId, companyId, name: "Switched agent", adapterType: "codex_local", status: "idle", adapterConfig: {} });
    const base = { companyId, agentId, invocationSource: "automation", triggerDetail: "system" };
    const [held] = await db.insert(heartbeatRuns).values({ ...base, status: "cancelled", errorCode: "provider_limit_wait", finishedAt: new Date(),
      resultJson: { providerLimitWait: { resetAt: resetAt.toISOString(), grantId: null, harness: "codex_local" } } }).returning();
    const [parked] = await db.insert(heartbeatRuns).values({ ...base, status: "scheduled_retry", scheduledRetryReason: "provider_limit_wait",
      scheduledRetryAt: resetAt, retryOfRunId: held.id, contextSnapshot: {} }).returning();
    const retryAt = async () => (await db.select().from(heartbeatRuns).where(eq(heartbeatRuns.id, parked.id)))[0].scheduledRetryAt!;
    return { agentId, resetAt, retryAt };
  }

  it("rechecks the parked run now when the agent switches to another harness", async () => {
    const f = await parkedOnCodexLimit();
    await agentService(db).update(f.agentId, { adapterType: "claude_local" });
    expect((await f.retryAt()).getTime()).toBeLessThanOrEqual(Date.now());
  });

  it("leaves the parked run waiting when the harness stays the same", async () => {
    const f = await parkedOnCodexLimit();
    await agentService(db).update(f.agentId, { adapterConfig: { model: "gpt-6.2-sol" } });
    expect(await f.retryAt()).toEqual(f.resetAt);
  });
});

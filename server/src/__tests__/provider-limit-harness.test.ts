import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import { agents, companies, createDb, heartbeatRuns } from "@paperclipai/db";
import { createProviderLimitWait } from "../services/heartbeat/provider-limit-wait.js";
import { planNativeStartupRetry } from "../services/native-runtime/native-startup-retry.js";
import { recoveryPostgresSupport, startRecoveryPostgres } from "./helpers/recovery-postgres.js";

const describePostgres = recoveryPostgresSupport.supported ? describe : describe.skip;
if (!recoveryPostgresSupport.supported) console.warn(`Skipping provider limit harness tests: ${recoveryPostgresSupport.reason}`);

/**
 * A host sign-in belongs to one harness: Claude Code's login and Codex's login
 * are different accounts, so a limit on one never holds runs on the other.
 */
describePostgres("provider limit holds by harness on the host's own sign-in", () => {
  let temporary: Awaited<ReturnType<typeof startRecoveryPostgres>>;
  let db: ReturnType<typeof createDb>;

  beforeAll(async () => {
    temporary = await startRecoveryPostgres("provider-limit-harness-");
    db = createDb(temporary.connectionString);
  }, 60_000);

  afterAll(async () => {
    await db?.$client.end({ timeout: 0 });
    await temporary?.cleanup();
  });

  const resetAt = () => new Date(Date.now() + 3 * 60 * 60_000);
  const usageLimit = (provider: string, runnerProfileJson: Record<string, unknown> | undefined) => ({
    status: "failed",
    startedAt: new Date(Date.now() - 7 * 60_000),
    finishedAt: new Date(Date.now() - 5 * 60_000),
    errorCode: "native_provider_usage_limit",
    resultJson: { providerFailure: { schema: "paperclip.provider-failure.v1", provider, phase: "turn",
      category: "quota_exhausted", retryability: "requires_action", retryAt: resetAt().toISOString(),
      message: "You've hit your usage limit." } },
    ...(runnerProfileJson ? { runnerProfileJson } : {}),
  });
  // Live case (MAC-1762): the agent ran Codex on the runner, then went back to Claude Code.
  const codexOnRunner = usageLimit("openai", {
    adapterDispatch: { adapterType: "paperclip_runner" },
    nativeExecutionInput: { provider: { kind: "codex", model: "gpt-6.2-sol" } },
  });
  const claudeLocal = usageLimit("anthropic", { adapterDispatch: { adapterType: "claude_local" } });
  const codexLocal = usageLimit("openai", { adapterDispatch: { adapterType: "codex_local" } });

  async function agentWith(adapterType: string, prior: Array<Record<string, unknown>>) {
    const companyId = randomUUID(), agentId = randomUUID();
    await db.insert(companies).values({ id: companyId, name: "Harness limit fixture", issuePrefix: `H${companyId.slice(0, 6)}` });
    await db.insert(agents).values({ id: agentId, companyId, name: "Switched agent", adapterType, status: "idle", adapterConfig: {} });
    for (const values of prior) {
      await db.insert(heartbeatRuns).values({ companyId, agentId, invocationSource: "automation", triggerDetail: "system", ...values });
    }
    return { companyId, agentId };
  }

  async function defer(f: { companyId: string; agentId: string }) {
    const [agent] = await db.select().from(agents).where(eq(agents.id, f.agentId));
    const [run] = await db.insert(heartbeatRuns).values({ companyId: f.companyId, agentId: f.agentId, status: "running",
      invocationSource: "automation", triggerDetail: "system", contextSnapshot: {} }).returning();
    const deps = {
      setRunStatusIfRunning: vi.fn(async () => ({ updated: true, run: { ...run, status: "cancelled" } })),
      setWakeupStatus: vi.fn(async () => undefined),
      appendRunEvent: vi.fn(async () => undefined),
      scheduleBoundedRetryForRun: vi.fn(async () => ({ outcome: "scheduled" })),
      releaseIssueExecutionAndPromote: vi.fn(async () => undefined),
      finalizeAgentStatus: vi.fn(async () => undefined),
      // The SSH host keeps its own login, as on dev-1.
      sshAuthentication: vi.fn(async () => "host" as const),
    };
    const deferred = await createProviderLimitWait(db, deps as never)
      .deferRunForProviderLimit(run, agent, { resumingAdmittedRun: false, conversation: false });
    const patch = (deps.setRunStatusIfRunning.mock.calls[0] as unknown as [string, string, { resultJson: Record<string, unknown> }] | undefined)?.[2];
    return { deferred, patch };
  }

  it("does not hold a Claude run for a Codex limit", async () => {
    expect((await defer(await agentWith("claude_local", [codexOnRunner]))).deferred).toBe(false);
    expect((await defer(await agentWith("claude_local", [codexLocal]))).deferred).toBe(false);
  });

  it("does not hold a Codex run for a Claude limit", async () => {
    expect((await defer(await agentWith("codex_local", [claudeLocal]))).deferred).toBe(false);
  });

  it("still holds a run on the same harness and records the harness on the wait", async () => {
    const claude = await defer(await agentWith("claude_local", [claudeLocal]));
    expect(claude.deferred).toBe(true);
    expect(claude.patch?.resultJson.providerLimitWait).toMatchObject({ harness: "claude_local" });
    // Codex on the runner and the Codex CLI on the host share one harness.
    expect((await defer(await agentWith("codex_local", [codexOnRunner]))).deferred).toBe(true);
  });

  it("a success on another harness does not clear a limit", async () => {
    const claudeOk = { status: "succeeded", startedAt: new Date(Date.now() - 3 * 60_000), finishedAt: new Date(Date.now() - 2 * 60_000),
      runnerProfileJson: { adapterDispatch: { adapterType: "claude_local" } } };
    expect((await defer(await agentWith("codex_local", [codexLocal, claudeOk]))).deferred).toBe(true);
  });

  it("applies a limit row with no recorded harness to every harness, as before", async () => {
    expect((await defer(await agentWith("claude_local", [usageLimit("openai", undefined)]))).deferred).toBe(true);
  });

  it("plans a startup retry of a Claude run without waiting for a Codex limit", async () => {
    const f = await agentWith("claude_local", [codexOnRunner]);
    const [run] = await db.insert(heartbeatRuns).values({ companyId: f.companyId, agentId: f.agentId, status: "running",
      invocationSource: "automation", triggerDetail: "system", runnerProfileJson: { adapterDispatch: { adapterType: "claude_local" } } }).returning();
    const plan = await planNativeStartupRetry({ db, binding: { companyId: f.companyId, agentId: f.agentId, runId: run.id },
      attempt: 1, retryable: true, failure: null, now: new Date() });
    expect(plan.providerCooldownAt).toBeNull();
  });
});

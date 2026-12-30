import { randomUUID } from "node:crypto";
import { sql } from "drizzle-orm";
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import type { AdapterExecutionResult } from "@paperclipai/adapter-utils";
import { agents, companies, costEvents, createDb, heartbeatRuns, issues, projects, type Db } from "@paperclipai/db";
import { getEmbeddedPostgresTestSupport, startEmbeddedPostgresTestDatabase } from "./helpers/embedded-postgres.js";
import { labelServedProvider } from "../../../packages/adapters/claude-local/src/server/acp-billing.js";
import { budgetService } from "../services/budgets.js";

const support = await getEmbeddedPostgresTestSupport();
const DAY = 24 * 60 * 60 * 1000;

(support.supported ? describe : describe.skip)("API-equivalent budgets", () => {
  let database: Awaited<ReturnType<typeof startEmbeddedPostgresTestDatabase>>;
  let db: Db;
  beforeAll(async () => {
    database = await startEmbeddedPostgresTestDatabase("budget-api-equivalent-");
    db = createDb(database.connectionString);
  }, 60_000);
  afterEach(async () => { await db.transaction(async tx => {
    await tx.execute(sql`SET LOCAL client_min_messages = warning`);
    await tx.execute(sql`TRUNCATE companies CASCADE`);
  }); });
  afterAll(async () => { await database?.cleanup(); });

  async function fixture() {
    const companyId = randomUUID(), agentId = randomUUID(), projectId = randomUUID(), otherProjectId = randomUUID(), issueId = randomUUID();
    await db.insert(companies).values({ id: companyId, name: "Budget", issuePrefix: `B${companyId.slice(0, 5).toUpperCase()}` });
    await db.insert(agents).values({ id: agentId, companyId, name: "Worker", role: "engineer", status: "active", adapterType: "claude_local" });
    await db.insert(projects).values([{ id: projectId, companyId, name: "Fork" }, { id: otherProjectId, companyId, name: "Other" }]);
    await db.insert(issues).values({ id: issueId, companyId, projectId, title: "Task", status: "todo", priority: "medium", issueNumber: 1, identifier: "B-1" });
    const charge = async (values: Partial<typeof costEvents.$inferInsert> & { costUsd?: number | null } = {}) => {
      const { costUsd = null, ...event } = values;
      const runId = randomUUID();
      await db.insert(heartbeatRuns).values({ id: runId, companyId, agentId, invocationSource: "assignment", status: "succeeded", usageJson: { costUsd } });
      await db.insert(costEvents).values({ companyId, agentId, heartbeatRunId: runId, idempotencyKey: `heartbeat:${runId}:final`,
        provider: "anthropic", biller: "anthropic", billingType: "subscription_included", model: "claude-opus-5-5",
        inputTokens: 0, cachedInputTokens: 0, outputTokens: 0, costCents: 0, occurredAt: new Date(), ...event });
    };
    const policy = (scopeType: "company" | "agent" | "project", amount: number) => budgetService(db).upsertPolicy(companyId, {
      scopeType, scopeId: scopeType === "company" ? companyId : scopeType === "agent" ? agentId : projectId,
      metric: "api_equivalent_cents", windowKind: "rolling_7d", amount }, null);
    return { companyId, agentId, projectId, otherProjectId, issueId, charge, policy };
  }

  it("counts plan usage at API prices over the last 7 days for project, agent and company budgets", async () => {
    const f = await fixture();
    await f.charge({ projectId: f.projectId, costUsd: 6 });
    // No project of its own: counts toward its task's project, priced from the table ($20/M output).
    await f.charge({ issueId: f.issueId, outputTokens: 100_000 });
    await f.charge({ projectId: f.otherProjectId, costUsd: 3 });
    await f.charge({ projectId: f.projectId, costUsd: 50, occurredAt: new Date(Date.now() - 8 * DAY) });

    const project = await f.policy("project", 1000);
    expect(project).toMatchObject({ observedAmount: 800, status: "warning", unpricedEventCount: 0 });
    expect(await f.policy("agent", 2000)).toMatchObject({ observedAmount: 1100 });
    expect(await f.policy("company", 2000)).toMatchObject({ observedAmount: 1100 });
    const billed = await budgetService(db).upsertPolicy(f.companyId, { scopeType: "project", scopeId: f.projectId,
      metric: "billed_cents", windowKind: "lifetime", amount: 1000 }, null);
    expect(billed.observedAmount).toBe(0);
  });

  it("stops new work in a project at 100% of its API-equivalent budget", async () => {
    const f = await fixture();
    await f.charge({ projectId: f.projectId, costUsd: 8 });
    await f.policy("project", 1000);
    expect(await budgetService(db).getInvocationBlock(f.companyId, f.agentId, { projectId: f.projectId })).toBeNull();
    await f.charge({ projectId: f.projectId, costUsd: 2 });
    const summary = await f.policy("project", 1000);
    expect(summary.status).toBe("hard_stop");
    expect(await budgetService(db).getInvocationBlock(f.companyId, f.agentId, { projectId: f.projectId }))
      .toMatchObject({ scopeType: "project", reason: "Project cannot start work because its budget hard-stop is still exceeded." });
  });

  it.each(["claude-opus-5-6", "claude-opus-5-7"])("does not stop a project for %s usage", async (model) => {
    const f = await fixture();
    await f.charge({ projectId: f.projectId, model, outputTokens: 100_000 });
    expect(await f.policy("project", 10_000)).toMatchObject({ observedAmount: 200, unpricedEventCount: 0, status: "ok" });
    expect(await budgetService(db).getInvocationBlock(f.companyId, f.agentId, { projectId: f.projectId })).toBeNull();
  });

  it("prices Codex plan runs from their tokens instead of counting them as unpriced", async () => {
    const f = await fixture();
    const codex = { provider: "openai", biller: "chatgpt", billingType: "subscription", costStatus: "unpriced", projectId: f.projectId } as const;
    await f.charge({ ...codex, model: "gpt-6.2-astra", inputTokens: 1_000_000 });
    expect(await f.policy("project", 10_000)).toMatchObject({ observedAmount: 800, unpricedEventCount: 0, status: "ok" });

    await f.charge({ ...codex, model: "unlisted-model", inputTokens: 1_000 });
    expect(await f.policy("project", 10_000)).toMatchObject({ unpricedEventCount: 1, unpricedUsageBlocked: true });
  });

  it("counts a GPT model run through Claude Code at list price, not at Claude Code's guess", async () => {
    const f = await fixture();
    // A real run: Claude Code guessed $0.6551955 ($5 / $0.50 / $25 per million tokens).
    await f.charge({ projectId: f.projectId, provider: "unknown", biller: "unknown", model: "gpt-6.2-sol[1m]",
      inputTokens: 45_368, cachedInputTokens: 641_761, outputTokens: 4_299, costUsd: 0.6551955 });
    expect(await f.policy("project", 10_000)).toMatchObject({ observedAmount: 19.79021, unpricedEventCount: 0, status: "ok" });

    await f.charge({ projectId: f.projectId, model: "claude-opus-5-6", inputTokens: 1_000, outputTokens: 1_000, costUsd: 1 });
    expect(await f.policy("project", 10_000)).toMatchObject({ observedAmount: 119.79021 });
  });

  it.each([
    ["no cost", null],
    ["a wrong cost above zero", 0.015],
  ])("counts free OpenRouter models at zero when Claude Code reports %s, but not a paid one", async (_case, costUsd) => {
    const f = await fixture();
    const run = (model: string) => {
      const { provider, biller, billingType, costUsd: cost, costStatus } = labelServedProvider<AdapterExecutionResult>({
        exitCode: 0, signal: null, timedOut: false, provider: "anthropic", biller: "anthropic", billingType: "subscription_included", model, costUsd });
      return f.charge({ projectId: f.projectId, model, inputTokens: 2_000, outputTokens: 200,
        provider: provider!, biller: biller!, billingType: billingType!, costStatus, costUsd: cost });
    };
    await run("z-ai/glm-5.3:free");
    await run("openai/gpt-oss-120b:free");
    expect(await f.policy("project", 10_000)).toMatchObject({ observedAmount: 0, unpricedEventCount: 0, status: "ok" });

    await run("z-ai/glm-5.3");
    expect(await f.policy("project", 10_000)).toMatchObject(costUsd === null
      ? { unpricedEventCount: 1, unpricedUsageBlocked: true }
      : { observedAmount: 1.5, unpricedEventCount: 0 });
  });

  it.each(["z-ai/glm-5.3:free", "openai/gpt-oss-120b:free"])("does not stop a budget when a run on %s loses its final receipt", async (model) => {
    const f = await fixture();
    await f.charge({ projectId: f.projectId, model, provider: "openrouter", biller: "openrouter",
      billingType: "metered_api", costStatus: "unpriced", inputTokens: 2_000, outputTokens: 200 });
    expect(await f.policy("project", 10_000)).toMatchObject({ observedAmount: 0, unpricedEventCount: 0, status: "ok" });
  });
});

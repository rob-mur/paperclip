import type { Environment } from "@paperclipai/shared";
import { describe, expect, it } from "vitest";
import { selectOverflowEnvironmentId, type EnvironmentOverflowDeps } from "./environment-overflow.js";
import { environmentCapacityDeferral } from "./retries.js";

// MAC-2588: a failed admission check was reported as "no free run slot", so an
// offline machine looked like a stuck lease. Each refusal now says why.
const env = (id: string, name: string, capacity: Record<string, unknown>) =>
  ({ id, name, status: "active", driver: "ssh", config: { capacity } }) as unknown as Environment;

describe("environment overflow refusals", () => {
  it("names why each candidate refused the run", async () => {
    const list = [env("a", "dev-3", { admissionCommand: ["paperclip-worker-ready", "robm@dev-3"] }),
      env("b", "laptop", { maxConcurrentRuns: 2 })];
    const deps: EnvironmentOverflowDeps = {
      getEnvironment: async (id) => list.find((e) => e.id === id) ?? null,
      findAffinityEnvironmentId: async () => null,
      countActiveLeases: async (id) => (id === "b" ? 2 : 0),
      activeLeaseRunIds: async () => ["run-1", "run-2"],
      admit: async () => false,
    };
    const refusals: string[] = [];
    expect(await selectOverflowEnvironmentId({ primaryEnvironmentId: "a", fallbackEnvironmentIds: ["b"] }, deps, refusals))
      .toBeNull();
    expect(refusals).toEqual([
      "dev-3: admission check `paperclip-worker-ready robm@dev-3` refused it",
      "laptop: 2 of 2 run slots taken (runs run-1, run-2)",
    ]);
    const deferral = environmentCapacityDeferral({
      run: { scheduledRetryReason: null, scheduledRetryAttempt: 0 }, environmentId: "a", wasIssueAssignee: false, refusals,
    });
    expect(deferral.message).toBe(
      "No environment admitted the run: dev-3: admission check `paperclip-worker-ready robm@dev-3` refused it; "
        + "laptop: 2 of 2 run slots taken (runs run-1, run-2)",
    );
  });
});

import { expect, test } from "@playwright/test";
import { completeOnboarding } from "../release-smoke/onboarding-scenario";

test("the release onboarding scenario passes against PR source", async ({ page }) => {
  test.setTimeout(90_000);
  await page.goto("/");
  await completeOnboarding(page, {
    companyName: `Source-Release-Smoke-${Date.now()}`,
    agentName: "Release Smoke Lead",
    anthropicApiKey: "paperclip-e2e-personal-claude-key",
  });
});

test.describe("with an agentless company selected", () => {
  // The app's service worker answers page navigations, and page.route does
  // not see requests a service worker handles. Block it so the /onboarding
  // route below runs.
  test.use({ serviceWorkers: "block" });

  test("the release onboarding scenario starts a new company when an agentless company is selected", async ({ page }) => {
    test.setTimeout(90_000);
    const response = await page.request.post("/api/companies", {
      data: { name: `Agentless-Release-Smoke-${Date.now()}` },
    });
    expect(response.ok()).toBe(true);
    const agentless = (await response.json()) as { id: string; issuePrefix: string };

    // The Dashboard's wizard writes its draft back when it prepares the setup
    // agent, which waits for the adapter registry. Hold the registry until the
    // scenario navigates to /onboarding, so that write lands after the scenario
    // has cleared the draft and before the old page unloads. In CI this order
    // happened only when the timing was unlucky.
    let releaseRegistry!: () => void;
    const registryReleased = new Promise<void>((resolve) => { releaseRegistry = resolve; });
    let navigatedToOnboarding = false;
    await page.route(
      (url) => url.pathname === "/api/adapters",
      async (route) => {
        await registryReleased;
        await route.continue();
      },
    );
    await page.route(
      (url) => url.pathname === "/onboarding",
      async (route) => {
        if (navigatedToOnboarding || !route.request().isNavigationRequest()) return route.continue();
        navigatedToOnboarding = true;
        const setupAgentCreated = page.waitForRequest((request) =>
          request.method() === "POST"
          && new URL(request.url()).pathname === `/api/companies/${agentless.id}/agents`);
        releaseRegistry();
        await setupAgentCreated;
        // The persist effect runs after the render that follows setSetupAgentId.
        await new Promise((resolve) => setTimeout(resolve, 1_000));
        await route.continue();
      },
    );

    // The Dashboard of an agentless company opens the wizard at the agent step
    // and persists that draft, which is the state other e2e tests can leave.
    await page.goto(`/${agentless.issuePrefix}/dashboard`);
    await expect(page.locator("#onboarding-agent-name")).toBeVisible({ timeout: 20_000 });
    await completeOnboarding(page, {
      companyName: `Source-Release-Smoke-${Date.now()}`,
      agentName: "Release Smoke Lead",
      anthropicApiKey: "paperclip-e2e-personal-claude-key",
    });
    expect(navigatedToOnboarding).toBe(true);
  });
});

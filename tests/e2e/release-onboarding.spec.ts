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

test("the release onboarding scenario starts a new company when an agentless company is selected", async ({ page }) => {
  test.setTimeout(90_000);
  const response = await page.request.post("/api/companies", {
    data: { name: `Agentless-Release-Smoke-${Date.now()}` },
  });
  expect(response.ok()).toBe(true);
  const agentless = (await response.json()) as { issuePrefix: string };
  // The Dashboard of an agentless company opens the wizard at the agent step
  // and persists that draft, which is the state other e2e tests can leave.
  await page.goto(`/${agentless.issuePrefix}/dashboard`);
  await expect(page.locator("#onboarding-agent-name")).toBeVisible({ timeout: 20_000 });
  await completeOnboarding(page, {
    companyName: `Source-Release-Smoke-${Date.now()}`,
    agentName: "Release Smoke Lead",
    anthropicApiKey: "paperclip-e2e-personal-claude-key",
  });
});

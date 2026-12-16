// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ApiEquivalentTopPanel } from "./ApiEquivalentTopPanel";

const mocks = vi.hoisted(() => ({ byProject: vi.fn(), byAgent: vi.fn() }));
vi.mock("../api/costs", () => ({ costsApi: mocks }));
vi.mock("@/lib/router", () => ({ Link: ({ to, children, ...props }: { to: string; children: React.ReactNode }) => <a href={to} {...props}>{children}</a> }));
(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

const api = (cents: number) => ({ cents, reportedCents: 0, listPriceCents: cents, unpricedTokens: 0, unpricedEvents: 0, unpricedModels: [], assumedPriceModels: [] });

describe("ApiEquivalentTopPanel", () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;
  beforeEach(() => { container = document.createElement("div"); document.body.appendChild(container); root = createRoot(container); });
  afterEach(() => { act(() => root.unmount()); container.remove(); vi.clearAllMocks(); });

  it("ranks this month's projects and agents by API-equivalent cost with their share", async () => {
    mocks.byProject.mockResolvedValue([
      { projectId: "p1", projectName: "Small", costCents: 0, inputTokens: 0, cachedInputTokens: 0, outputTokens: 0, apiEquivalent: api(2500) },
      { projectId: null, projectName: null, costCents: 0, inputTokens: 0, cachedInputTokens: 0, outputTokens: 0, apiEquivalent: api(2500) },
      { projectId: "p2", projectName: "Big", costCents: 0, inputTokens: 0, cachedInputTokens: 0, outputTokens: 0, apiEquivalent: api(5000) },
    ]);
    mocks.byAgent.mockResolvedValue([
      { agentId: "a1", agentName: "Coder", costCents: 0, inputTokens: 0, cachedInputTokens: 0, outputTokens: 0, apiEquivalent: api(10000) },
    ]);
    const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    await act(async () => root.render(<QueryClientProvider client={client}><ApiEquivalentTopPanel companyId="company" /></QueryClientProvider>));
    await vi.waitFor(() => expect(container.textContent).toContain("This month at API prices"));

    expect(mocks.byProject.mock.calls[0]?.[1]).toMatch(/^\d{4}-\d{2}-01T00:00:00.000Z$/);
    const text = container.textContent ?? "";
    expect(text).toContain("This month at API prices");
    expect(text.indexOf("Big")).toBeLessThan(text.indexOf("Small"));
    expect(text).toContain("Big$50.0050%");
    expect(text).toContain("Unattributed$25.0025%");
    expect(text).toContain("Coder$100.00100%");
    expect(container.querySelector("a")?.getAttribute("href")).toBe("/costs");
  });
});

// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { MemoryRouter } from "react-router-dom";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { PluginUiContribution } from "@/api/plugins";
import { queryKeys } from "@/lib/queryKeys";
vi.mock("@/context/CompanyContext", () => ({ useCompany: () => ({ selectedCompany: { id: "company-1", issuePrefix: "ACM" } }) }));

import { _resetPluginModuleLoader, PluginSlotOutlet } from "./slots";

const contribution: PluginUiContribution = {
  pluginId: "navigation", pluginKey: "fixture.navigation", displayName: "Navigation", version: "1",
  uiEntryFile: "index.js", launchers: [],
  slots: [{ type: "organizationSwitcher", id: "navigation", displayName: "Organizations", exportName: "Switcher" }],
};
let root: Root;
let container: HTMLDivElement;
let client: QueryClient;
beforeEach(() => {
  Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });
  vi.stubGlobal("__paperclipPluginBridge__", {});
  client = new QueryClient({ defaultOptions: { queries: { retry: false, staleTime: Infinity } } });
  container = document.createElement("div"); document.body.append(container); root = createRoot(container);
});
afterEach(async () => {
  await act(async () => root.unmount()); container.remove(); client.clear(); _resetPluginModuleLoader();
  vi.unstubAllGlobals(); vi.restoreAllMocks();
});

it("shows a load error in the outlet, with a link to the plugin's settings, when the module fails to load", async () => {
  vi.stubGlobal("fetch", vi.fn(async () => new Response("missing", { status: 404, statusText: "Not Found" })));
  vi.spyOn(console, "error").mockImplementation(() => {});
  client.setQueryData(queryKeys.plugins.uiContributions, [contribution]);
  await act(async () => root.render(
    <MemoryRouter>
      <QueryClientProvider client={client}><PluginSlotOutlet slotTypes={["organizationSwitcher"]} context={{}} /></QueryClientProvider>
    </MemoryRouter>,
  ));
  await vi.waitFor(() => expect(container.textContent).toContain("Navigation: failed to load"));
  const alert = container.querySelector('[role="alert"]');
  expect(alert?.textContent).toContain("404");
  const link = alert?.querySelector("a");
  expect(link?.textContent).toBe("Open plugin settings");
  expect(link?.getAttribute("href")).toBe("/ACM/company/settings/instance/plugins/navigation");
});

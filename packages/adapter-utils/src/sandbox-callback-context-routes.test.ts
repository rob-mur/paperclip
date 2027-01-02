import { describe, expect, it } from "vitest";
import {
  authorizeSandboxCallbackBridgeRequestWithRoutes,
  HTTP2_SANDBOX_CALLBACK_BRIDGE_ROUTE_ALLOWLIST,
} from "./sandbox-callback-bridge.js";

const contextRequests = [
  { method: "GET", path: "/api/assets/screenshot-1/content" },
  { method: "GET", path: "/api/companies/company-1/skills/skill-1" },
  { method: "GET", path: "/api/companies/company-1/skills/skill-1/files", query: "?path=references%2Fworkflow.md" },
  { method: "PATCH", path: "/api/companies/company-1/skills/skill-1/files" },
  { method: "POST", path: "/api/companies/company-1/slack/tasks/task-1/tools" },
  { method: "GET", path: "/api/issues/task-1/diagnostics/wakes" },
  { method: "POST", path: "/api/issues/task-1/monitor/check-now" },
  { method: "GET", path: "/api/responsibilities/responsibility-1" },
  { method: "GET", path: "/api/responsibilities/responsibility-1/status-report" },
  { method: "POST", path: "/api/responsibilities/responsibility-1/status-report" },
];

const promptedRequests = [
  { method: "POST", path: "/api/issues/task-1/routine-suggestions" },
  { method: "GET", path: "/api/companies/company-1/responsibilities", query: "?ownerUserId=user-1" },
  { method: "GET", path: "/api/companies/company-1/responsibility-areas" },
  { method: "PATCH", path: "/api/responsibilities/responsibility-1" },
  { method: "POST", path: "/api/responsibilities/responsibility-1/links" },
  { method: "POST", path: "/api/responsibilities/responsibility-1/metrics/primary/readings" },
];

const conversationRequests = [
  { method: "POST", path: "/api/issues/task-1/bar-proposals" },
  { method: "POST", path: "/api/issues/task-1/automation-proposals" },
  { method: "POST", path: "/api/issues/task-1/dashboard-changes" },
  { method: "POST", path: "/api/routines/routine-1/standing-check-results" },
];

const deniedRequests = [
  { method: "POST", path: "/api/assets/screenshot-1/content" },
  { method: "DELETE", path: "/api/assets/screenshot-1/content" },
  { method: "GET", path: "/api/assets/screenshot-1/content/extra" },
  { method: "PATCH", path: "/api/companies/company-1/skills/skill-1" },
  { method: "PATCH", path: "/api/companies/company-1/skills/skill-1/files/extra" },
  { method: "DELETE", path: "/api/companies/company-1/skills/skill-1/files" },
  { method: "GET", path: "/api/companies/company-1/skills/skill-1/files/extra" },
  { method: "GET", path: "/api/companies/company-1/slack/tasks/task-1/tools" },
  { method: "POST", path: "/api/companies/company-1/slack/tasks/task-1/tools/extra" },
  { method: "POST", path: "/api/companies/company-1/slack/connections" },
  { method: "POST", path: "/api/issues/task-1/diagnostics/wakes" },
  { method: "GET", path: "/api/issues/task-1/diagnostics/wakes/extra" },
  { method: "GET", path: "/api/issues/task-1/monitor/check-now" },
  { method: "POST", path: "/api/issues/task-1/monitor/check-now/extra" },
  { method: "POST", path: "/api/issues/task-1/recovery-actions/resolve" },
  { method: "DELETE", path: "/api/responsibilities/responsibility-1" },
  { method: "POST", path: "/api/responsibilities/responsibility-1/status-report/request" },
  { method: "POST", path: "/api/issues/task-1/routine-suggestions/suggestion-1/accept" },
  { method: "POST", path: "/api/companies/company-1/responsibilities" },
  { method: "POST", path: "/api/companies/company-1/responsibility-areas" },
  { method: "DELETE", path: "/api/responsibilities/responsibility-1/links/link-1" },
  { method: "POST", path: "/api/responsibilities/responsibility-1/file" },
  { method: "PUT", path: "/api/responsibilities/responsibility-1/metrics" },
  { method: "POST", path: "/api/issues/task-1/bar-proposals/proposal-1/accept" },
  { method: "POST", path: "/api/issues/task-1/automation-proposals/proposal-1/accept" },
  { method: "POST", path: "/api/issues/task-1/dashboard-changes/proposal-1/accept" },
];

describe.each([
  ["queue", undefined],
  ["HTTP/2", HTTP2_SANDBOX_CALLBACK_BRIDGE_ROUTE_ALLOWLIST],
] as const)("sandbox task context over %s", (_transport, routes) => {
  it.each(contextRequests)("admits documented context request $method $path", request => {
    expect(authorizeSandboxCallbackBridgeRequestWithRoutes(request, routes)).toBeNull();
  });

  it.each(promptedRequests)("admits a call the server prompts ask for: $method $path", request => {
    expect(authorizeSandboxCallbackBridgeRequestWithRoutes(request, routes)).toBeNull();
  });

  it.each(conversationRequests)("admits a proposal or standing check report: $method $path", request => {
    expect(authorizeSandboxCallbackBridgeRequestWithRoutes(request, routes)).toBeNull();
  });

  it.each(deniedRequests)("keeps unrelated operations denied: $method $path", request => {
    expect(authorizeSandboxCallbackBridgeRequestWithRoutes(request, routes))
      .toBe(`Route not allowed: ${request.method} ${request.path}`);
  });
});

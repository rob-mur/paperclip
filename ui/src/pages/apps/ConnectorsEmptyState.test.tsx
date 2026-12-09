// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { ConnectorsEmptyState } from "./ConnectorsEmptyState";

vi.mock("@/lib/router", () => ({
  Link: ({ to, children }: { to: string; children: React.ReactNode }) => <a href={to}>{children}</a>,
}));

describe("ConnectorsEmptyState", () => {
  it("says nothing is installed and points to the instance plugins page", () => {
    const html = renderToStaticMarkup(<ConnectorsEmptyState source="installed" />);
    expect(html).toContain("No connectors are installed");
    expect(html).not.toContain("match");
    expect(html).toContain('href="/instance/settings/plugins"');
  });
});

// @vitest-environment jsdom
import { describe, expect, it, vi } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { ConnectorsEmptyState } from "./ConnectorsEmptyState";

vi.mock("@/lib/router", () => ({
  Link: ({ to, children }: { to: string; children: React.ReactNode }) => <a href={to}>{children}</a>,
}));

describe("ConnectorsEmptyState", () => {
  it("says nothing is installed and points to the instance plugins page", () => {
    const html = renderToStaticMarkup(<ConnectorsEmptyState query="" source="installed" onClearSearch={() => {}} />);
    expect(html).toContain("No connectors are installed");
    expect(html).not.toContain("match");
    expect(html).toContain('href="/instance/settings/plugins"');
  });

  it("names the search when a search matches nothing", () => {
    const html = renderToStaticMarkup(<ConnectorsEmptyState query=" slack " source="all" onClearSearch={() => {}} />);
    expect(html).toContain("No connectors match “slack”.");
    expect(html).toContain("Clear search");
  });
});

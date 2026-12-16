import { describe, expect, it } from "vitest";
import type { ApiEquivalent } from "@paperclipai/shared";
import { sortCostRows, topApiEquivalentRows } from "./cost-ranking";

function api(cents: number): ApiEquivalent {
  return { cents, reportedCents: 0, listPriceCents: cents, unpricedTokens: 0, unpricedEvents: 0, unpricedModels: [], assumedPriceModels: [] };
}

function row(id: string | null, apiCents: number, costCents = 0, tokens = 0) {
  return { id, costCents, inputTokens: tokens, cachedInputTokens: 0, outputTokens: 0, apiEquivalent: api(apiCents) };
}

describe("sortCostRows", () => {
  const rows = [row("a", 100, 5, 30), row("b", 300, 1, 10), row("c", 200, 9, 20)];

  it("sorts by API-equivalent, spend or tokens, highest first", () => {
    expect(sortCostRows(rows, "apiEquivalent").map(r => r.id)).toEqual(["b", "c", "a"]);
    expect(sortCostRows(rows, "spend").map(r => r.id)).toEqual(["c", "a", "b"]);
    expect(sortCostRows(rows, "tokens").map(r => r.id)).toEqual(["a", "c", "b"]);
  });
});

describe("topApiEquivalentRows", () => {
  it("keeps the top rows with their share of the total and adds the unattributed row", () => {
    const result = topApiEquivalentRows(
      [row("a", 100), row(null, 200), row("b", 600), row("c", 100), row("d", 0)],
      { limit: 2, isUnattributed: r => r.id === null },
    );
    expect(result.totalCents).toBe(1000);
    expect(result.rows.map(r => [r.row.id, r.cents, r.sharePct])).toEqual([["b", 600, 60], ["a", 100, 10]]);
    expect(result.unattributed).toMatchObject({ cents: 200, sharePct: 20 });
  });

  it("leaves out an unattributed row worth nothing", () => {
    expect(topApiEquivalentRows([row("a", 100), row(null, 0)], { limit: 5, isUnattributed: r => r.id === null }).unattributed).toBeNull();
  });
});

import type { ApiEquivalent } from "@paperclipai/shared";

export type CostSortKey = "apiEquivalent" | "spend" | "tokens";

export const COST_SORT_LABELS: Record<CostSortKey, string> = {
  apiEquivalent: "API price",
  spend: "Spend",
  tokens: "Tokens",
};

type CostRow = {
  costCents: number;
  inputTokens: number;
  cachedInputTokens: number;
  outputTokens: number;
  apiEquivalent?: ApiEquivalent;
};

function sortValue(row: CostRow, key: CostSortKey): number {
  if (key === "spend") return row.costCents;
  if (key === "tokens") return row.inputTokens + row.cachedInputTokens + row.outputTokens;
  return row.apiEquivalent?.cents ?? 0;
}

/** Highest first. Ties keep the server's order. */
export function sortCostRows<T extends CostRow>(rows: readonly T[], key: CostSortKey): T[] {
  return rows.slice().sort((a, b) => sortValue(b, key) - sortValue(a, key));
}

export type RankedCostRow<T> = { row: T; cents: number; sharePct: number };

/**
 * The `limit` attributed rows with the highest API-equivalent cost, each with
 * its share of the total, plus the unattributed row when it is worth anything.
 */
export function topApiEquivalentRows<T extends CostRow>(
  rows: readonly T[],
  { limit, isUnattributed }: { limit: number; isUnattributed: (row: T) => boolean },
): { rows: RankedCostRow<T>[]; unattributed: RankedCostRow<T> | null; totalCents: number } {
  const totalCents = rows.reduce((sum, row) => sum + sortValue(row, "apiEquivalent"), 0);
  const rank = (row: T): RankedCostRow<T> => {
    const cents = sortValue(row, "apiEquivalent");
    return { row, cents, sharePct: totalCents > 0 ? Math.round((cents / totalCents) * 100) : 0 };
  };
  const attributed = sortCostRows(rows.filter(row => !isUnattributed(row)), "apiEquivalent")
    .filter(row => sortValue(row, "apiEquivalent") > 0)
    .slice(0, limit)
    .map(rank);
  const unattributedRow = rows.find(isUnattributed);
  const unattributed = unattributedRow && sortValue(unattributedRow, "apiEquivalent") > 0 ? rank(unattributedRow) : null;
  return { rows: attributed, unattributed, totalCents };
}

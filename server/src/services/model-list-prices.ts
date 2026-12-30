import { isOpenRouterFreeModel } from "@paperclipai/adapter-utils";

export const MODEL_LIST_PRICES_VERSION = "list-prices-2026-12-30.2";
export const MODEL_LIST_PRICE_SOURCES = [
  "https://platform.claude.com/docs/en/about-claude/pricing",
  "https://developers.openai.com/api/docs/pricing",
  "https://openrouter.ai/docs/guides/routing/model-variants/free",
] as const;

export type ListPriceRates = readonly [input: string, cachedInput: string, cacheWrite: string, output: string];

/** One entry prices every OpenRouter free model. */
const OPENROUTER_FREE = "openrouter:free";

export const MODEL_LIST_PRICES: Readonly<Record<string, ListPriceRates>> = {
  "claude-fable-5-2": ["8", "0.2", "16", "40"],
  "claude-opus-5-6": ["4", "0.2", "8", "20"],
  "claude-opus-5-5": ["4", "0.2", "8", "20"],
  "claude-opus-5": ["5", "0.5", "10", "25"],
  "claude-sonnet-5-6": ["2", "0.1", "4", "10"],
  "claude-sonnet-5-5": ["2", "0.1", "4", "10"],
  "claude-sonnet-5": ["2", "0.2", "4", "10"],
  "claude-sonnet-4-6": ["3", "0.3", "6", "15"],
  "claude-haiku-5-5": ["0.1", "0.01", "0.2", "0.5"],
  "claude-haiku-4-5": ["1", "0.1", "2", "5"],
  "gpt-6-astra": ["10", "1", "12.5", "50"],
  "gpt-6-sol": ["2", "0.2", "2.5", "10"],
  "gpt-6.3-astra": ["8", "0.4", "10", "40"],
  "gpt-6.2-astra": ["8", "0.4", "10", "40"],
  "gpt-6.2-sol": ["2", "0.1", "2.5", "10"],
  "gpt-6.1-sol": ["2", "0.1", "2.5", "10"],
  "gpt-6.1-terra": ["1", "0.05", "1.25", "5"],
  "gpt-6-luna": ["0.1", "0.01", "0.125", "0.5"],
  "gpt-5.6-sol": ["5", "0.5", "6.25", "30"],
  [OPENROUTER_FREE]: ["0", "0", "0", "0"],
};

const MODEL_ALIASES: Readonly<Record<string, string>> = {
  opus: "claude-opus-5-6",
  sonnet: "claude-sonnet-5-6",
  haiku: "claude-haiku-5-5",
};

type ModelVersion = { family: string; version: number };

function parseModelVersion(name: string): ModelVersion | null {
  const claude = /^claude-([a-z]+)-(\d{1,2})(?:-(\d{1,2}))?$/.exec(name);
  if (claude) return { family: `claude-${claude[1]}`, version: Number(claude[2]) * 100 + Number(claude[3] ?? 0) };
  const gpt = /^gpt-(\d{1,2})(?:\.(\d{1,2}))?-([a-z]+)$/.exec(name);
  if (gpt) return { family: `gpt-${gpt[3]}`, version: Number(gpt[1]) * 100 + Number(gpt[2] ?? 0) };
  return null;
}

/** The newest listed version of the model's family, when the table lists a version older than the model. */
function newestListedInFamily(name: string): string | null {
  const wanted = parseModelVersion(name);
  if (!wanted) return null;
  const listed = Object.keys(MODEL_LIST_PRICES)
    .map((key) => ({ key, parsed: parseModelVersion(key) }))
    .filter(({ parsed }) => parsed?.family === wanted.family)
    .sort((a, b) => b.parsed!.version - a.parsed!.version);
  return listed.some(({ parsed }) => parsed!.version < wanted.version) ? listed[0].key : null;
}

/**
 * The table entry that prices a model. `assumed` is true when the model itself
 * is not listed and takes the price of the newest listed version of its family,
 * so a new release does not stop budgets until the table has its price.
 */
export function resolveListPriceModel(model: string): { key: string; assumed: boolean } | null {
  // Before the vendor prefix is removed: it is part of a free model's ID.
  if (isOpenRouterFreeModel(model.trim())) return { key: OPENROUTER_FREE, assumed: false };
  const name = model.trim().toLowerCase()
    .replace(/^(anthropic|openai)\//, "")
    .replace(/\[[^\]]*\]$/, "")
    .replace(/-\d{8}$/, "");
  if (!name) return null;
  const resolved = Object.hasOwn(MODEL_ALIASES, name) ? MODEL_ALIASES[name] : name;
  if (Object.hasOwn(MODEL_LIST_PRICES, resolved)) return { key: resolved, assumed: false };
  const key = newestListedInFamily(resolved);
  return key ? { key, assumed: true } : null;
}

export interface ListPriceTokens {
  inputTokens: number;
  cachedInputTokens: number;
  cacheWriteTokens?: number;
  outputTokens: number;
}

export function priceAtListPrice(model: string, tokens: ListPriceTokens): number | null {
  const resolved = resolveListPriceModel(model);
  if (!resolved) return null;
  const cacheWrite = tokens.cacheWriteTokens ?? 0;
  const counts = [tokens.inputTokens - cacheWrite, tokens.cachedInputTokens, cacheWrite, tokens.outputTokens];
  if (counts.some((count) => !Number.isFinite(count) || count < 0)) return null;
  const rates = MODEL_LIST_PRICES[resolved.key];
  return counts.reduce((cents, count, index) => cents + (count * Number(rates[index])) / 10_000, 0);
}

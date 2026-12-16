import fs from "node:fs/promises";
import path from "node:path";
import { z } from "zod";
import { logger } from "../middleware/logger.js";
import { MODEL_LIST_PRICES, setFeedPrices, type ListPriceRates } from "./model-list-prices.js";
import { readBoundedResponse } from "./native-runtime/runner-api-client.js";
import { guardedRemoteHttpFetch } from "./remote-http-fetch.js";

export const PRICE_FEED_REFRESH_MS = 24 * 60 * 60 * 1000;
export const PRICE_FEED_RETRY_MS = 60 * 60 * 1000;
const TIMEOUT_MS = 30_000;
/** The file was 6.8 MB in December 2026. */
const MAX_BYTES = 32 * 1024 * 1024;
/** A rate that moves by more than this factor is a sharp change. */
const SHARP_CHANGE = 2;

const rate = z.number().finite().nonnegative();
const feedEntrySchema = z.object({
  litellm_provider: z.enum(["anthropic", "openai"]),
  mode: z.enum(["chat", "responses"]),
  input_cost_per_token: rate.positive(),
  output_cost_per_token: rate.positive(),
  cache_read_input_token_cost: rate.nullish(),
  cache_creation_input_token_cost: rate.nullish(),
  cache_creation_input_token_cost_above_1hr: rate.nullish(),
});

const savedRate = z.string().min(1).refine((value) => Number(value) >= 0);
const savedCopySchema = z.object({
  fetchedAt: z.number(),
  prices: z.record(z.string(), z.tuple([savedRate, savedRate, savedRate, savedRate])),
  heldModels: z.array(z.string()),
});
type SavedCopy = z.infer<typeof savedCopySchema>;

export interface ModelPriceFeedOptions {
  url: string;
  /** Where the last good copy is kept, so a restart does not lose it. */
  copyPath: string;
  now?: () => number;
  fetch?: (url: URL, init: RequestInit) => Promise<Response>;
}

/** Dollars per million tokens, without the noise of binary fractions. */
function perMillion(costPerToken: number): string {
  return String(Number((costPerToken * 1_000_000).toPrecision(12)));
}

/** The Claude and GPT prices in LiteLLM's price file. Throws when it has none. */
export function parsePriceFeed(raw: unknown): Record<string, ListPriceRates> {
  const file = z.record(z.string(), z.unknown()).parse(raw);
  const prices: Record<string, ListPriceRates> = {};
  for (const [key, value] of Object.entries(file)) {
    if (!/^(claude|gpt)-[a-z0-9.-]+$/.test(key)) continue;
    const parsed = feedEntrySchema.safeParse(value);
    if (!parsed.success) continue;
    // Lookups drop a date suffix. The undated entry wins when both are there.
    const name = key.replace(/-\d{8}$/, "");
    if (name !== key && Object.hasOwn(file, name)) continue;
    const entry = parsed.data;
    prices[name] = [
      perMillion(entry.input_cost_per_token),
      perMillion(entry.cache_read_input_token_cost ?? entry.input_cost_per_token),
      // Claude Code writes the 1-hour cache, as the table in the code assumes.
      perMillion(entry.cache_creation_input_token_cost_above_1hr ?? entry.cache_creation_input_token_cost ?? entry.input_cost_per_token),
      perMillion(entry.output_cost_per_token),
    ];
  }
  for (const vendor of ["claude-", "gpt-"]) {
    if (!Object.keys(prices).some((name) => name.startsWith(vendor))) throw new Error(`The price file has no ${vendor}* prices`);
  }
  return prices;
}

function isSharpChange(from: ListPriceRates, to: ListPriceRates): boolean {
  return from.some((value, index) => {
    const [low, high] = [Number(value), Number(to[index])].sort((a, b) => a - b);
    return high > low * SHARP_CHANGE;
  });
}

/**
 * Adds a new download to the last good prices. A model that is gone from the
 * file keeps its price. A sharp change is held back, unless the table in the
 * code agrees with it: updating the table is how a person accepts the change.
 */
export function mergeFeedPrices(lastGood: Readonly<Record<string, ListPriceRates>>, incoming: Readonly<Record<string, ListPriceRates>>) {
  const prices: Record<string, ListPriceRates> = { ...lastGood };
  const heldModels: string[] = [];
  for (const [name, rates] of Object.entries(incoming)) {
    const known = [lastGood, MODEL_LIST_PRICES].filter((source) => Object.hasOwn(source, name)).map((source) => source[name]);
    if (known.length === 0 || known.some((old) => !isSharpChange(old, rates))) prices[name] = rates;
    else heldModels.push(name);
  }
  return { prices, heldModels };
}

export function modelPriceFeed(options: ModelPriceFeedOptions) {
  const now = options.now ?? Date.now;
  const fetchRemote = options.fetch ?? ((url, init) => guardedRemoteHttpFetch(url, init, {
    error: (message) => new Error(message), responseTimeoutMs: TIMEOUT_MS,
  }));
  let copy: SavedCopy = { fetchedAt: 0, prices: {}, heldModels: [] };
  let nextFetch = 0;
  let pending: Promise<void> | null = null;

  /** Takes over the copy an earlier process saved. */
  async function load() {
    try {
      copy = savedCopySchema.parse(JSON.parse(await fs.readFile(options.copyPath, "utf8")));
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code !== "ENOENT") logger.warn({ err }, "Ignored an unreadable saved copy of the model prices");
      return;
    }
    // A held price is checked again at once: the table may accept it by now.
    nextFetch = copy.heldModels.length > 0 ? 0 : Math.min(copy.fetchedAt, now()) + PRICE_FEED_REFRESH_MS;
    setFeedPrices(copy.prices);
  }

  async function save() {
    try {
      await fs.mkdir(path.dirname(options.copyPath), { recursive: true });
      const temporary = `${options.copyPath}.${process.pid}.tmp`;
      await fs.writeFile(temporary, JSON.stringify(copy));
      await fs.rename(temporary, options.copyPath);
    } catch (err) {
      logger.warn({ err }, "Could not save the model prices; a restart will need a new download");
    }
  }

  async function refresh() {
    try {
      const response = await fetchRemote(new URL(options.url), {
        method: "GET", headers: { Accept: "application/json" }, redirect: "error", signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      if (!response.ok) {
        await response.body?.cancel();
        throw new Error(`The price file answered HTTP ${response.status}`);
      }
      const incoming = parsePriceFeed(JSON.parse((await readBoundedResponse(response, MAX_BYTES)).toString("utf8")));
      copy = { fetchedAt: now(), ...mergeFeedPrices(copy.prices, incoming) } as SavedCopy;
      nextFetch = copy.fetchedAt + PRICE_FEED_REFRESH_MS;
      setFeedPrices(copy.prices);
      if (copy.heldModels.length > 0) logger.warn({ models: copy.heldModels }, "Kept the old price of models whose price changed sharply in the price file");
      await save();
    } catch (err) {
      nextFetch = now() + PRICE_FEED_RETRY_MS;
      logger.warn({ err }, "Could not read the model price file; keeping the last good prices");
    }
  }

  /** Starts a download when the last one is a day old. Cost reads call this, so an idle server downloads nothing. */
  function refreshIfDue(): Promise<void> {
    if (!pending && now() >= nextFetch) pending = refresh().finally(() => { pending = null; });
    return pending ?? Promise.resolve();
  }

  return { load, refreshIfDue, heldModels: () => copy.heldModels, models: () => Object.keys(copy.prices) };
}

let active: ReturnType<typeof modelPriceFeed> | null = null;

export async function startModelPriceFeed(options: ModelPriceFeedOptions): Promise<void> {
  const feed = modelPriceFeed(options);
  await feed.load();
  active = feed;
}

/** Does not wait for the download: a cost read uses the prices at hand. */
export function refreshModelPricesIfDue(): void {
  void active?.refreshIfDue();
}

/** The running feed, or null when it is off. */
export function activeModelPriceFeed() {
  return active;
}

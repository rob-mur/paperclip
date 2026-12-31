import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MODEL_LIST_PRICES, newerThanListed, priceAtListPrice, resolveListPriceModel, setFeedPrices } from "./model-list-prices.js";
import { modelPriceFeed, parsePriceFeed, PRICE_FEED_REFRESH_MS, PRICE_FEED_RETRY_MS } from "./model-price-feed.js";

const MTOK = 1_000_000;
const outputCents = (model: string) => priceAtListPrice(model, { inputTokens: 0, cachedInputTokens: 0, outputTokens: MTOK });

function entry(provider: "anthropic" | "openai", input: number, output: number, extra: Record<string, unknown> = {}) {
  return {
    litellm_provider: provider, mode: "chat", input_cost_per_token: input / MTOK, output_cost_per_token: output / MTOK,
    cache_read_input_token_cost: input / 10 / MTOK, cache_creation_input_token_cost: (input * 1.25) / MTOK, ...extra,
  };
}

const FEED = {
  sample_spec: { mode: "one of: chat, embedding" },
  "claude-saga-6": entry("anthropic", 6, 30, { cache_creation_input_token_cost_above_1hr: 12 / MTOK }),
  "claude-opus-5-5": entry("anthropic", 4, 20, { cache_read_input_token_cost: 0.2 / MTOK, cache_creation_input_token_cost_above_1hr: 8 / MTOK }),
  "gpt-7-nova": entry("openai", 3, 12),
};

describe("model price feed", () => {
  let directory: string;
  let time: number;
  let answer: () => Response;
  const fetchFeed = vi.fn(async () => answer());

  beforeEach(async () => {
    directory = await fs.mkdtemp(path.join(os.tmpdir(), "model-price-feed-"));
    time = Date.UTC(2026, 11, 31);
    answer = () => Response.json(FEED);
    fetchFeed.mockClear();
  });
  afterEach(async () => {
    setFeedPrices({});
    await fs.rm(directory, { recursive: true, force: true });
  });

  const feed = () => modelPriceFeed({
    url: "https://prices.example/feed.json", copyPath: path.join(directory, "data", "model-prices.json"), now: () => time, fetch: fetchFeed,
  });

  it("gives a model that is only in the feed the feed's price", async () => {
    expect(outputCents("claude-saga-6")).toBeNull();
    await feed().refreshIfDue();
    expect(priceAtListPrice("claude-saga-6", { inputTokens: 2 * MTOK, cacheWriteTokens: MTOK, cachedInputTokens: MTOK, outputTokens: MTOK }))
      .toBeCloseTo(600 + 60 + 1200 + 3000, 6);
    expect(resolveListPriceModel("claude-saga-6")).toEqual({ key: "claude-saga-6", assumed: false });
    // GPT has no 1-hour cache write, so the ordinary rate counts.
    expect(priceAtListPrice("gpt-7-nova", { inputTokens: MTOK, cacheWriteTokens: MTOK, cachedInputTokens: 0, outputTokens: 0 })).toBeCloseTo(375, 6);
  });

  it.each<[string, () => Response]>([
    ["a network failure", () => { throw new Error("offline"); }],
    ["an HTTP error", () => new Response("no", { status: 503 })],
    ["cut-off JSON", () => new Response(JSON.stringify(FEED).slice(0, 80))],
    ["JSON of another shape", () => Response.json([])],
    ["a file without prices", () => Response.json({ "claude-opus-5-5": {}, "gpt-7-nova": {} })],
    ["a file without one vendor", () => Response.json({ "claude-opus-5-5": FEED["claude-opus-5-5"] })],
    ["a file without a known model", () => Response.json({ ...FEED, "claude-saga-6": undefined })],
    ["a known model without a usable price", () => Response.json({ ...FEED, "claude-saga-6": entry("anthropic", 0, -1) })],
  ])("removes no price after %s", async (_name, broken) => {
    const prices = feed();
    await prices.refreshIfDue();
    answer = broken;
    time += PRICE_FEED_REFRESH_MS;
    await prices.refreshIfDue();
    expect(fetchFeed).toHaveBeenCalledTimes(2);
    expect(outputCents("claude-saga-6")).toBe(3000);
    for (const model of Object.keys(MODEL_LIST_PRICES).filter((name) => /^(claude|gpt)-/.test(name))) expect(outputCents(model)).not.toBeNull();
  });

  it("keeps the last good copy over a restart, and the table when the copy is broken", async () => {
    await feed().refreshIfDue();
    setFeedPrices({});
    const restarted = feed();
    await restarted.load();
    expect(outputCents("claude-saga-6")).toBe(3000);
    await restarted.refreshIfDue();
    expect(fetchFeed).toHaveBeenCalledTimes(1);

    setFeedPrices({});
    await fs.writeFile(path.join(directory, "data", "model-prices.json"), "{broken");
    await feed().load();
    expect(outputCents("claude-opus-5-5")).toBe(2000);
  });

  it("downloads once a day, and an hour after a failure", async () => {
    const prices = feed();
    await Promise.all([prices.refreshIfDue(), prices.refreshIfDue()]);
    time += PRICE_FEED_REFRESH_MS - 1;
    await prices.refreshIfDue();
    expect(fetchFeed).toHaveBeenCalledTimes(1);
    answer = () => new Response("no", { status: 500 });
    time += 1;
    await prices.refreshIfDue();
    await prices.refreshIfDue();
    expect(fetchFeed).toHaveBeenCalledTimes(2);
    time += PRICE_FEED_RETRY_MS;
    await prices.refreshIfDue();
    expect(fetchFeed).toHaveBeenCalledTimes(3);
  });

  it("holds a sharp change of a known price and takes a small one", async () => {
    const prices = feed();
    await prices.refreshIfDue();
    answer = () => Response.json({ ...FEED, "claude-saga-6": entry("anthropic", 60, 300), "gpt-7-nova": entry("openai", 4, 15), "gpt-6-luna": entry("openai", 1, 5) });
    time += PRICE_FEED_REFRESH_MS;
    await prices.refreshIfDue();
    expect(outputCents("claude-saga-6")).toBe(3000);
    expect(outputCents("gpt-6-luna")).toBe(50);
    expect(outputCents("gpt-7-nova")).toBe(1500);
    expect(prices.heldModels()).toEqual(["claude-saga-6", "gpt-6-luna"]);
  });

  it("takes a sharp change that the table in the code agrees with", async () => {
    const copyPath = path.join(directory, "data", "model-prices.json");
    await fs.mkdir(path.dirname(copyPath));
    await fs.writeFile(copyPath, JSON.stringify({ fetchedAt: time, prices: { "claude-opus-5-5": ["40", "2", "80", "200"] }, heldModels: ["claude-opus-5-5"] }));
    const prices = feed();
    await prices.load();
    await prices.refreshIfDue();
    expect(outputCents("claude-opus-5-5")).toBe(2000);
    expect(prices.heldModels()).toEqual([]);
  });

  it("reads Claude and GPT chat models only, and prefers the undated entry", () => {
    expect(Object.keys(parsePriceFeed({
      ...FEED,
      "claude-saga-6-20270101": entry("anthropic", 1, 1),
      "claude-tale-1-20270101": entry("anthropic", 1, 1),
      "gpt-image-3": entry("openai", 1, 1, { mode: "image_generation" }),
      "claude-opus-9": entry("anthropic", 1, 1, { litellm_provider: "bedrock" }),
      "openrouter/gpt-9-sol": entry("openai", 1, 1),
    })).sort()).toEqual(["claude-opus-5-5", "claude-saga-6", "claude-tale-1", "gpt-7-nova"]);
  });
});

describe("newerThanListed", () => {
  it("names new versions and new families, not older or special models", () => {
    const dropdown = ["claude-opus-5-6[1m]", "claude-haiku-4-5-20251001", "gpt-6.3-astra", "gpt-6.2-sol"];
    expect(newerThanListed([
      "claude-opus-5-7", "claude-opus-5-6", "claude-opus-4-5", "claude-haiku-5-5", "claude-saga-6", "claude-fable-5",
      "gpt-6.3-sol", "gpt-6-cyber", "gpt-7-nova", "gpt-7-nova-law",
    ], dropdown)).toEqual(["claude-haiku-5-5", "claude-opus-5-7", "claude-saga-6", "gpt-6.3-sol", "gpt-7-nova"]);
    expect(newerThanListed(["gpt-7-nova"], ["claude-opus-5-6"])).toEqual([]);
  });
});

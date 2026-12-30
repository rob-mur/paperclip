import { describe, expect, it } from "vitest";
import { priceAtListPrice, resolveListPriceModel } from "./model-list-prices.js";

const MTOK = 1_000_000;

describe("priceAtListPrice", () => {
  it("prices ordinary input and output at the model's list rates", () => {
    expect(priceAtListPrice("claude-opus-5-5", { inputTokens: MTOK, cachedInputTokens: 0, outputTokens: MTOK })).toBe(2400);
  });

  it("prices cache writes and cache reads separately; input includes cache writes", () => {
    expect(priceAtListPrice("claude-opus-5-5", {
      inputTokens: MTOK, cacheWriteTokens: MTOK, cachedInputTokens: MTOK, outputTokens: 0,
    })).toBe(820);
  });

  it("prices the Codex gpt-6.2-sol model", () => {
    expect(priceAtListPrice("gpt-6.2-sol", { inputTokens: MTOK, cachedInputTokens: 0, outputTokens: MTOK })).toBe(1200);
  });

  it("prices gpt-5.6-sol at OpenAI's current list rates", () => {
    expect(priceAtListPrice("gpt-5.6-sol", {
      inputTokens: 2 * MTOK, cacheWriteTokens: MTOK, cachedInputTokens: MTOK, outputTokens: MTOK,
    })).toBe(4175);
  });

  it("resolves aliases and provider prefixes", () => {
    const tokens = { inputTokens: 1234, cachedInputTokens: 56, outputTokens: 789 };
    expect(priceAtListPrice("opus", tokens)).toBe(priceAtListPrice("claude-opus-5-5", tokens));
    expect(priceAtListPrice("openai/gpt-6.1-terra", { inputTokens: MTOK, cachedInputTokens: MTOK, outputTokens: 0 })).toBeCloseTo(105, 6);
    expect(resolveListPriceModel("anthropic/claude-sonnet-5-5")?.key).toBe("claude-sonnet-5-5");
    expect(resolveListPriceModel("claude-haiku-4-5-20251001")?.key).toBe("claude-haiku-4-5");
    expect(resolveListPriceModel("claude-opus-5-5[1m]")?.key).toBe("claude-opus-5-5");
  });

  it("returns null for unknown models and impossible token counts", () => {
    expect(priceAtListPrice("mystery-model", { inputTokens: 10, cachedInputTokens: 0, outputTokens: 10 })).toBeNull();
    expect(priceAtListPrice("claude-opus-5-5", { inputTokens: 1, cacheWriteTokens: 2, cachedInputTokens: 0, outputTokens: 0 })).toBeNull();
    expect(resolveListPriceModel("")).toBeNull();
  });
});

describe("resolveListPriceModel", () => {
  it.each([
    ["claude-opus-5-6", "claude-opus-5-6", false],
    ["claude-sonnet-5-6", "claude-sonnet-5-6", false],
    ["claude-opus-5-7[1m]", "claude-opus-5-6", true],
    ["claude-haiku-6-20270301", "claude-haiku-5-5", true],
    ["gpt-6.4-astra", "gpt-6.3-astra", true],
    ["openai/gpt-7-sol", "gpt-6.2-sol", true],
  ])("prices %s as %s (assumed: %s)", (model, key, assumed) => {
    expect(resolveListPriceModel(model)).toEqual({ key, assumed });
  });

  it.each(["z-ai/glm-5.3:free", "openai/gpt-oss-120b:free"])("prices the OpenRouter free model %s at zero", (model) => {
    expect(priceAtListPrice(model, { inputTokens: MTOK, cachedInputTokens: MTOK, outputTokens: MTOK })).toBe(0);
  });

  it.each(["z-ai/glm-5.3", "glm-5.3:free", "claude-saga-6", "gpt-7-nova", "gpt-7", "claude-opus-4-1"])("does not guess a price for %s", (model) => {
    expect(resolveListPriceModel(model)).toBeNull();
  });
});

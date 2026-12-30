import type { AdapterBillingType, AdapterExecutionResult } from "@paperclipai/adapter-utils";
import { parseObject } from "@paperclipai/adapter-utils/server-utils";
import { isClaudeModelId } from "./model-order.js";

export function resolveManagedApiKeyBilling(
  config: Record<string, unknown>,
): { provider: string; biller: string; billingType: AdapterBillingType; preferRequestedModel: true } | null {
  const connection = parseObject(config.managedAiConnection);
  const provider = typeof connection.provider === "string" ? connection.provider.trim() : "";
  if (connection.method !== "api_key" || !provider) return null;
  return {
    provider,
    biller: parseObject(config.managedAiRouting).kind === "bedrock" ? "aws_bedrock" : provider,
    billingType: "metered_api",
    preferRequestedModel: true,
  };
}

export function resolveEnvBillingIdentity(
  readEnvValue: (key: string) => string,
): { provider: string; biller: string; billingType: AdapterBillingType } {
  const bedrockFlag = readEnvValue("CLAUDE_CODE_USE_BEDROCK");
  const bedrock = bedrockFlag === "1" || bedrockFlag === "true" || Boolean(readEnvValue("ANTHROPIC_BEDROCK_BASE_URL"));
  const billingType: AdapterBillingType = bedrock
    ? "metered_api"
    : readEnvValue("ANTHROPIC_API_KEY")
    ? "api"
    : "subscription";
  return {
    provider: "anthropic",
    biller: bedrock ? "aws_bedrock" : "anthropic",
    billingType,
  };
}

type ServedRecord = Pick<
  AdapterExecutionResult,
  | "provider" | "biller" | "model" | "billingType" | "usageByModel" | "resultJson"
  | "costUsd" | "costUsdExact" | "cacheAdjustedCostUsd" | "costStatus" | "pricingProvenance"
>;

/** OpenRouter serves this exact ID at no charge. Without the `:free` suffix, the same model is paid. */
const OPENROUTER_FREE_MODEL = "z-ai/glm-5.3:free";

/**
 * Claude Code can point at an Anthropic-compatible gateway that serves other
 * models. When no model the session reports is a Claude model, Paperclip cannot
 * tell who served the run, so it records the provider and biller as unknown.
 * The free OpenRouter model is the exception: its ID names the provider and the
 * price, so the cost Claude Code guesses for a model it does not know is dropped.
 */
export function labelServedProvider<T extends ServedRecord>(record: T): T {
  if (record.provider !== "anthropic") return record;
  const reported = record.usageByModel?.map((part) => part.model)
    ?? Object.keys(parseObject(record.resultJson?.modelUsage));
  const models = reported.length > 0 ? reported : [record.model ?? ""];
  if (models.every((model) => model === OPENROUTER_FREE_MODEL)) {
    return {
      ...record,
      provider: "openrouter",
      biller: "openrouter",
      billingType: "metered_api",
      costUsd: 0,
      costUsdExact: null,
      cacheAdjustedCostUsd: null,
      costStatus: "reported",
      pricingProvenance: undefined,
      ...(record.usageByModel && { usageByModel: record.usageByModel.map((part) => ({ ...part, costUsd: 0 })) }),
    };
  }
  const servedByOther = models.every((model) => model.trim() && model !== "mixed" && !isClaudeModelId(model));
  return servedByOther ? { ...record, provider: "unknown", biller: "unknown" } : record;
}

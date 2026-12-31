import type { ModelPriceNotices } from "@paperclipai/shared";
import { listAdapterModels } from "../adapters/registry.js";
import { newerThanListed } from "./model-list-prices.js";
import { activeModelPriceFeed } from "./model-price-feed.js";

/** What a person has to look at in the price feed, or null when the feed is off. */
export async function currentModelPriceNotices(): Promise<ModelPriceNotices | null> {
  const feed = activeModelPriceFeed();
  if (!feed) return null;
  const dropdown = (await Promise.all(["claude_local", "codex_local"].map(listAdapterModels))).flat();
  return { heldModels: feed.heldModels(), unlistedModels: newerThanListed(feed.models(), dropdown.map((model) => model.id)) };
}

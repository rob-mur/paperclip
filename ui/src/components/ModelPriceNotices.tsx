import type { ModelPriceNotices as Notices } from "@paperclipai/shared";

/** Says what a person has to look at in the daily model price download. */
export function ModelPriceNotices({ notices }: { notices?: Notices | null }) {
  if (!notices) return null;
  return (
    <>
      {notices.heldModels.length > 0 && <p role="status" className="text-sm text-muted-foreground">
        Old price kept for {notices.heldModels.join(", ")}: the new price in the price feed is very different. Check it before you accept it.
      </p>}
      {notices.unlistedModels.length > 0 && <p className="text-sm text-muted-foreground">
        New models that are not in the model list: {notices.unlistedModels.join(", ")}. Test them on your plan before you add them.
      </p>}
    </>
  );
}

import { Link2 } from "lucide-react";
import { Link } from "@/lib/router";
import type { CatalogSource } from "./CatalogSourceFilters";

/** What the connectors list shows when it has no rows and no search. */
export function ConnectorsEmptyState({ source }: { source: CatalogSource }) {
  return (
    <div className="flex flex-col items-start gap-3 rounded-xl border border-dashed border-border bg-card px-4 py-6 text-sm text-muted-foreground">
      <p className="flex items-center gap-2"><Link2 className="h-4 w-4" />
        {source === "installed" ? "No connectors are installed." : "No connectors are available here."}
      </p>
      <p>
        Runtime plugins, such as dashboard widgets, are in{" "}
        <Link to="/instance/settings/plugins" className="text-foreground underline underline-offset-4">Settings → Instance → Plugins</Link>.
      </p>
    </div>
  );
}

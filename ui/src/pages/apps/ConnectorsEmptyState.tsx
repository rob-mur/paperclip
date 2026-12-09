import { Link2 } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Link } from "@/lib/router";
import type { CatalogSource } from "./CatalogSourceFilters";

/** What the connectors list shows when it has no rows to show. */
export function ConnectorsEmptyState({ query, source, onClearSearch }: {
  query: string;
  source: CatalogSource;
  onClearSearch: () => void;
}) {
  const search = query.trim();
  return (
    <div className="flex flex-col items-start gap-3 rounded-xl border border-dashed border-border bg-card px-4 py-6 text-sm text-muted-foreground">
      {search ? (
        <>
          <p className="flex items-center gap-2"><Link2 className="h-4 w-4" />No connectors match “{search}”.</p>
          <Button variant="outline" size="sm" onClick={onClearSearch}>Clear search</Button>
        </>
      ) : (
        <>
          <p className="flex items-center gap-2"><Link2 className="h-4 w-4" />
            {source === "installed" ? "No connectors are installed." : "No connectors are available here."}
          </p>
          <p>
            Runtime plugins, such as dashboard widgets, are in{" "}
            <Link to="/instance/settings/plugins" className="text-foreground underline underline-offset-4">Settings → Instance → Plugins</Link>.
          </p>
        </>
      )}
    </div>
  );
}

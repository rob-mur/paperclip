import { Button } from "@/components/ui/button";
import { COST_SORT_LABELS, type CostSortKey } from "../lib/cost-ranking";

const KEYS = Object.keys(COST_SORT_LABELS) as CostSortKey[];

/** Picks which figure a cost list is sorted by, highest first. */
export function CostSortToggle({ value, onChange, label }: { value: CostSortKey; onChange: (key: CostSortKey) => void; label: string }) {
  return (
    <div role="group" aria-label={label} className="flex items-center gap-1 text-xs text-muted-foreground">
      <span>Sort:</span>
      {KEYS.map(key => (
        <Button
          key={key}
          type="button"
          size="xs"
          variant={key === value ? "secondary" : "ghost"}
          aria-pressed={key === value}
          onClick={() => onChange(key)}
        >
          {COST_SORT_LABELS[key]}
        </Button>
      ))}
    </div>
  );
}

import { useQuery } from "@tanstack/react-query";
import { Link } from "@/lib/router";
import { Card } from "@/components/ui/card";
import { costsApi } from "../api/costs";
import { queryKeys } from "../lib/queryKeys";
import { topApiEquivalentRows, type RankedCostRow } from "../lib/cost-ranking";
import { formatCents } from "../lib/utils";
import { API_EQUIVALENT_TOOLTIP } from "./ApiEquivalentAmount";

const TOP_ROWS = 5;

function utcMonthStart(now = new Date()): string {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 1)).toISOString();
}

type Line = { key: string; name: string; cents: number; sharePct: number };

function line<T>(ranked: RankedCostRow<T>, key: string, name: string): Line {
  return { key, name, cents: ranked.cents, sharePct: ranked.sharePct };
}

function RankedList({ title, lines }: { title: string; lines: Line[] }) {
  return (
    <Card className="block py-0 divide-y divide-border overflow-hidden">
      <div className="px-4 py-2 text-xs font-medium text-muted-foreground">{title}</div>
      {lines.length === 0 ? (
        <p className="px-4 py-2 text-sm text-muted-foreground">No usage this month.</p>
      ) : lines.map(entry => (
        <div key={entry.key} className="flex items-baseline justify-between gap-3 px-4 py-2 text-sm">
          <span className="min-w-0 truncate" title={entry.name}>{entry.name}</span>
          <span className="shrink-0 tabular-nums">
            <span className="font-mono">{formatCents(entry.cents)}</span>
            <span className="ml-2 inline-block w-10 text-right text-xs text-muted-foreground">{entry.sharePct}%</span>
          </span>
        </div>
      ))}
    </Card>
  );
}

/** Dashboard panel: the projects and agents that used the most this month, at API prices. */
export function ApiEquivalentTopPanel({ companyId }: { companyId: string }) {
  const from = utcMonthStart();
  const { data } = useQuery({
    queryKey: [...queryKeys.costs(companyId, from, "dashboard-top")],
    queryFn: async () => {
      const [byProject, byAgent] = await Promise.all([
        costsApi.byProject(companyId, from),
        costsApi.byAgent(companyId, from),
      ]);
      return { byProject, byAgent };
    },
  });
  if (!data) return null;

  const projects = topApiEquivalentRows(data.byProject, { limit: TOP_ROWS, isUnattributed: row => row.projectId === null });
  const agents = topApiEquivalentRows(data.byAgent, { limit: TOP_ROWS, isUnattributed: () => false });
  if (projects.totalCents === 0 && agents.totalCents === 0) return null;

  const projectLines = projects.rows.map(r => line(r, r.row.projectId!, r.row.projectName ?? r.row.projectId!));
  if (projects.unattributed) projectLines.push(line(projects.unattributed, "unattributed", "Unattributed"));
  const agentLines = agents.rows.map(r => line(r, r.row.agentId ?? "services", r.row.agentName ?? r.row.agentId ?? "Paperclip services"));

  return (
    <section className="min-w-0">
      <div className="mb-3 flex items-baseline justify-between gap-3">
        <h3 className="text-sm font-semibold text-muted-foreground uppercase tracking-wide" title={API_EQUIVALENT_TOOLTIP}>
          This month at API prices
        </h3>
        <Link to="/costs" className="text-xs text-muted-foreground underline underline-offset-2 hover:text-foreground">
          All costs
        </Link>
      </div>
      <div className="grid gap-4 md:grid-cols-2">
        <RankedList title="Top projects" lines={projectLines} />
        <RankedList title="Top agents" lines={agentLines} />
      </div>
    </section>
  );
}

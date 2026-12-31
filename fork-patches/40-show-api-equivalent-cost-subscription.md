# Show the API-equivalent cost of subscription usage

Carried feature. Plan-billed runs are stored at $0, so the Costs page, each agent, the dashboard, each project and a task's cost summary also show an "API-equivalent" cost: the usage at API prices, from the price Claude Code reported for the run or a list-price table (Opus 5.6 and 5.5: $4 / $0.20 / $8 / $20 per million input / cached input / cache write / output tokens). A Claude or GPT model that is not in the table, but is newer than a listed version of its family, takes the price of the newest listed version, and the Costs page names it as "price assumed" (MAC-3878). The price Claude Code reported counts only for Claude models: it prices every other model at a guess of $5 / $0.50 / $25, so a listed GPT model takes the list price, and an unlisted one keeps the guess (MAC-3907). Prices come first from LiteLLM's published price file, read as data about once a day when costs are read; the last good copy is kept on disk, then the table, then the family price apply. A price that changes by more than 2x is held until the table agrees, and the Costs page names held models and new models that are not in the model dropdown. Budgets that count API-equivalent spend use the same prices; metered billing does not. `doc/model-prices.md` has the details (MAC-3890). Worked out at read time; spend, budgets and accounting do not change, and there is no migration (MAC-1689). A cost event without a project counts toward its task's current project, so usage moves out of "Unattributed" when the task gets a project later; the stored event does not change. The dashboard has a "This month at API prices" panel with the top projects and agents and their share, and the Costs page sorts its agent and project lists by API-equivalent cost first, with a toggle for spend or tokens. Plan usage reported after a run closed is priced from the list-price table, and the project and task figures are read in the same snapshot as their rows (Greptile on #25518, MAC-2558). Port of upstream's open PR #22745 for agents, dashboard and total, plus our extension for projects, tasks, the dashboard panel and the sort. Owner's word on 2026-12-16 (MAC-1689)

## Upstream

PR [#22745](https://github.com/paperclipai/paperclip/pull/22745) by another contributor, open, not reviewed (agents, dashboard, total). Our extension: PR [#25518](https://github.com/paperclipai/paperclip/pull/25518), opened 2026-12-16, stacked on #22745. Price feed: feature request [#28295](https://github.com/paperclipai/paperclip/issues/28295), filed 2026-12-31 with the owner's word (MAC-3890); its PR opens after #22745 merges (MAC-4026)

## Remove when

Upstream merges #22745 and #25518 or an equal change, with the task-project fallback, the dashboard panel and the sort: `server/src/__tests__/api-equivalent-costs.test.ts`, `server/src/services/model-price-feed.test.ts`, `ui/src/lib/cost-ranking.test.ts` and `ui/src/components/ApiEquivalentTopPanel.test.tsx` pass on the tag without our commits

## Removal check

```release-track
{
  "subjects": [
    "feat(costs): show the API-equivalent cost of subscription usage",
    "feat(costs): show the API-equivalent cost per project and per task"
  ],
  "check": {
    "kind": "test",
    "files": [
      "server/src/__tests__/api-equivalent-costs.test.ts",
      "server/src/services/model-price-feed.test.ts",
      "ui/src/lib/cost-ranking.test.ts",
      "ui/src/components/ApiEquivalentTopPanel.test.tsx"
    ]
  }
}
```

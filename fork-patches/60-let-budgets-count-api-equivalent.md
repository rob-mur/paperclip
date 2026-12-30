# Let budgets count API-equivalent spend

Carried feature. A budget can count API-equivalent spend instead of billed spend: `metric: "api_equivalent_cents"` on a project, agent or company policy, with any window including `rolling_7d`. It counts the figure row 40 shows on the Costs page, so plan-billed runs stored at $0 use up the budget, and the 80% warning and the hard stop at 100% work as for billed spend. A Codex run reports no price and is stored `unpriced`; its tokens are priced from the list-price table, so it no longer counts as unpriced usage. OpenRouter free models (`<vendor>/<model>:free`) are priced at $0, so a run on one that loses its final receipt does not stop a budget (MAC-3904). Only tokens on a model with no list price and no older listed version in its family (row 40), and usage-less events of unknown billing, count as unpriced. The metric has no reservations: a run in flight counts once its usage is recorded. Billed-spend budgets do not change (MAC-3759). Owner's word on 2026-12-29 (MAC-3731, one-off exception to the maintenance-only rule)

## Upstream

None yet. Builds on row 40 (#22745, #25518); an upstream PR can stack on #25518 once the owner approves it

## Remove when

Upstream ships an equal budget metric: `server/src/__tests__/budget-api-equivalent.test.ts` passes on the tag without our commit

## Removal check

```release-track
{
  "subjects": [
    "feat(budgets): let budgets count API-equivalent spend"
  ],
  "check": {
    "kind": "test",
    "files": [
      "server/src/__tests__/budget-api-equivalent.test.ts"
    ]
  }
}
```

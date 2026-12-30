# Settle legacy runs whose final usage receipt never arrives

Bug fix. A legacy run that ends without its final usage receipt is settled once the closure bound passes (`ACCOUNTING_CLOSURE_TIMEOUT_MS`, 10 minutes after it finished), the same as a native run: its known usage is recorded and flagged `accountingClosureTimedOut`. Before, the bound applied only to native runs, and the legacy process receipt never covers a cancelled run, a run with no recorded process or a remote one, so these runs kept `cost_accounting_pending` forever. 395 runs between 8 and 29 Dec were stuck this way (MAC-3813, MAC-3819); they settle on the first reconciler pass after deploy. A late receipt still reconciles through the late-receipt path. The commit is the change of upstream PR #23593. Added alone under 55 live patches (MAC-3491)

## Upstream

[#23540](https://github.com/paperclipai/paperclip/issues/23540) (existing issue); fix in PR [#23593](https://github.com/paperclipai/paperclip/pull/23593) (not ours)

## Remove when

Upstream settles a legacy run past the closure bound: `run-cost-accounting.test.ts` "settles a legacy run past the closure bound when its final usage receipt never arrived" passes on the new tag without this commit

## Removal check

```release-track
{
  "subjects": [
    "fix(costs): settle legacy runs whose final usage receipt never arrives"
  ],
  "check": {
    "kind": "test",
    "files": [
      "server/src/services/run-cost-accounting.test.ts"
    ],
    "name": "settles a legacy run past the closure bound when its final usage receipt never arrived"
  }
}
```

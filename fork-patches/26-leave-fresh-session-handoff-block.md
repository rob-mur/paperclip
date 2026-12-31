# Leave the Fresh session handoff block out of wake prompts by default

Carried feature. A fresh agent session's first prompt leaves out the "Fresh session handoff" block, which repeats history the current request and continuation sections already carry (30.8% of wake prompt text). The instance setting `enableFreshSessionHandoff` (experimental, default off) puts it back without a deploy. Ships with MAC-854. Saves about 2.9M weighted tokens a day on top of MAC-854 (MAC-805 L3b, MAC-858). Owner's word on 2026-12-11 (MAC-805)

## Upstream

PR [#25074](https://github.com/paperclipai/paperclip/pull/25074), opened 2026-12-14 (owner approved with the feature, MAC-805 / MAC-490). Does not depend on row 25's PR

## Remove when

Upstream leaves the handoff block out of a fresh wake prompt by default: `native-session-handoff.test.ts` "leaves the handoff out without reading task history by default" (the test name in #25074) passes on the new tag without this commit

## Removal check

```release-track
{
  "subjects": [
    "Leave the Fresh session handoff block out of wake prompts by default"
  ],
  "check": {
    "kind": "test",
    "files": [
      "server/src/__tests__/fresh-session-handoff-setting.test.ts"
    ],
    "name": "leaves the handoff block out of a fresh wake prompt by default"
  }
}
```

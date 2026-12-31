# Poll an idle callback bridge queue less often

Bug fix. The callback bridge worker doubles its sleep up to 1 s while its request queue stays empty, and goes back to the poll interval when a request arrives. Before, it listed the queue every 100 ms for the whole run, which on an SSH target is 10 remote commands a second per idle agent (MAC-2368, MAC-2383). Owner's word: yes (owner, 2026-12-22, MAC-2383)

## Upstream

[#22048](https://github.com/paperclipai/paperclip/issues/22048), same SSH login load

## Remove when

`sandbox-callback-bridge.test.ts` "polls an empty queue less and less often, and stops without waiting out the idle sleep" passes on the new tag without this commit

## Removal check

```release-track
{
  "subjects": [
    "Poll an idle callback bridge queue less often"
  ],
  "check": {
    "kind": "test",
    "files": [
      "packages/adapter-utils/src/sandbox-callback-bridge.test.ts"
    ],
    "name": "polls an empty queue less and less often, and stops without waiting out the idle sleep"
  }
}
```

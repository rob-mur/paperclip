# Let a due monitor wake the agent on a chat that waits for the person

Bug fix. A due task monitor wakes the agent on its chat while the chat waits for the person (`conversationState` "waiting"). Before, the wake guard for waiting chats did not count a monitor as a reason to wake, so the monitor was skipped on every tick without a receipt, retried every two hours for ever, showed as overdue, and "Check now" failed with "Monitor check failed" (MAC-2460). Owner's word: yes (owner, 2026-12-22, MAC-2460)

## Upstream

[#26799](https://github.com/paperclipai/paperclip/issues/26799), filed upstream 2026-12-22. Upstream fixed it on master in [#27736](https://github.com/paperclipai/paperclip/pull/27736) (`15e1ba385`, 2026-12-28) (MAC-3645)

## Remove when

The new tag contains upstream commit `15e1ba385` (#27736)

## Removal check

```release-track
{
  "subjects": [
    "Let a due monitor wake the agent on a chat that waits for the person"
  ],
  "check": {
    "kind": "ancestor",
    "commit": "15e1ba385"
  }
}
```

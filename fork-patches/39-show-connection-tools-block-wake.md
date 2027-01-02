# Show the Connection tools block in wake prompts only when a task needs it

Carried feature. The default agent prompt shows the "Connection tools:" block (about 2,460 characters, about 980 tokens) only when the wake may need it: the task has a `connection_intent` card, a connection card woke the agent, the task title, description or wake comments mention connecting, an integration, OAuth, credentials, secrets, API keys or access, or the wake has no task. The server reads the card together with the other task context, so the check adds no database round trip (MAC-4136), sets `context.paperclipConnectionGuidance`, and the template renders it. "Task question guidance" in the task markdown is cut from about 1.1k characters to a short pointer to the "Historical questions" rule in the `paperclip-ask` skill (row 18), which now also has the rule on dismissed questions. On 14 Dec, 961 runs carried the block and 2 used it, both on connection tasks. Offline replay: about 1.0M weighted units a day, up to 1.5M with the guidance cut (MAC-1673 lever 1). Owner's word on 2026-12-16 (MAC-1673)

## Upstream

PR [#25535](https://github.com/paperclipai/paperclip/pull/25535), opened 2026-12-16 (MAC-1706); no upstream issue

## Remove when

Upstream leaves the connection block out of an ordinary wake prompt by default. Check by hand: render the default prompt template for a task wake with no connection card or connection text on the new tag without this commit

## Removal check

```release-track
{
  "subjects": [
    "Show the Connection tools block in wake prompts only when a task needs it"
  ],
  "check": {
    "kind": "manual",
    "note": "upstream leaves the connection block out of an ordinary wake prompt; a test check cannot tell: our test imports our own helper, which a clean tag does not have"
  }
}
```

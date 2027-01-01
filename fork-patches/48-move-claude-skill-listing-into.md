# Move the Claude skill listing into the cached system prompt

Carried feature. Before each fresh Claude session, the runner starts Claude Code once on the run's host with the agent's own flags, an API address that refuses connections and no retries, reads the exact skill listing from the session file, and deletes that file (no model call, no tokens, about 0.4 to 1.5 s). It puts that listing in the system prompt under "Skills you can invoke" and starts the run with `SLASH_COMMAND_TOOL_CHAR_BUDGET=1`, so Claude Code lists every skill, plugin skills included, by name only. The section is the listing's own text, so it stays byte-stable between runs of one agent. A resumed session hides descriptions only if it started with the listing (`skillListingInSystemPrompt` in the session params). If the probe fails, or the agent uses Bedrock, Vertex or Foundry, the run starts as before. Saves about 0.8M weighted units a day (MAC-1759 lever C, MAC-1789). Owner's word on 2026-12-18 (MAC-1759, design picked on MAC-1789)

## Upstream

Upstream PR paperclipai/paperclip#26120 (carried feature, owner approved with the feature, MAC-490)

## Remove when

Upstream puts Claude Code's skill listing in the cached system prompt. Check by hand: on the new tag without this commit, a fresh run's first request carries skill descriptions only in the system block

## Removal check

```release-track
{
  "subjects": [
    "Move the Claude skill listing into the cached system prompt"
  ],
  "check": {
    "kind": "manual",
    "note": "upstream puts Claude Code's skill listing in the system prompt; checked at the weekly fork check"
  }
}
```

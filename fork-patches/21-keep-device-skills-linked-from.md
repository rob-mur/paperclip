# Keep device skills linked from ~/.agents/skills when adapters sync skills

Bug fix. Adapter skill sync removes only links into the Paperclip checkout's own `.agents/skills`, not every link whose target has `/.agents/skills/` in it. Before this, the opencode, gemini, pi, cursor and acpx adapters deleted every device skill that `npx skills` links from `~/.agents/skills` (`ralph*`, `forge-*`, `review-*`). Pi now reads its home when it runs, not at import, and the adapter tests that ran a real `execute()` (`adapter-cost-failure-paths.test.ts` and 6 others) use a temp `HOME`, so a test run no longer writes into the real `~/.claude`, `~/.gemini`, `~/.cursor`, `~/.pi` or `~/.codex` (MAC-724, MAC-725)

## Upstream

[#24501](https://github.com/paperclipai/paperclip/issues/24501), filed 2026-12-11. Owner's word on 2026-12-11 (MAC-725). Fix in [#24612](https://github.com/paperclipai/paperclip/pull/24612) by another contributor, opened 2026-12-12, not merged. We track it and do not open our own PR (owner, 2026-12-14, MAC-949; follow-up MAC-1350)

## Remove when

Upstream keeps a skills-home link into a `.agents/skills` dir outside the Paperclip checkout: `paperclip-skill-utils.test.ts` "keeps device skills that npx skills links into ~/.agents/skills" passes on the new tag without this commit

## Removal check

```release-track
{
  "subjects": [
    "Keep device skills linked from ~/.agents/skills when adapters sync skills"
  ],
  "check": {
    "kind": "test",
    "files": [
      "server/src/__tests__/paperclip-skill-utils.test.ts"
    ],
    "name": "keeps device skills that npx skills links into ~/.agents/skills"
  }
}
```

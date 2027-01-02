# Slim the Paperclip skill: move less common workflows to references/extended.md

Carried feature. The Paperclip skill's `SKILL.md` keeps the hot path (about 50K characters, about 17K tokens, down from 84K) and moves 23 less common sections to `references/extended.md`, each listed under "Less Common Workflows" with when to read it. An agent that installs the skill from an invite gets one file, so that file also holds `extended.md` (MAC-4136). Saves about 64M weighted tokens a week (owner picked this lever on MAC-546, filed as MAC-570). The Generated Artifacts, Task Documents and Planning sections also move, to `references/artifacts.md`, `references/issue-documents.md` and `references/planning.md`, each with a one-line pointer in `SKILL.md` (owner approved, MAC-1673 lever 3, filed as MAC-1681). A small `paperclip-ask` skill (about 6K characters) holds the common steps: question cards, task monitors, task documents and the final disposition. Legacy adapters mount it by default next to the operational skill (`PAPERCLIP_ASK_SKILL_KEY` in `resolveLegacyPaperclipDesiredSkillNames`), and migration `0533_paperclip_ask_runtime_skill.sql` (0514 on `v2026.1207.0`, 0521 on `v2026.1214.0`; upstream `v2026.1221.0` already uses 0521–0532) adds it to the legacy skill list in `paperclip_agent_selects_runtime_skill` and `paperclip_skill_runtime_changed`, so a change to it invalidates their runtimes. The migration ends with a DO block that fails unless both functions list `paperclip-ask`. Without it, the startup history repair (`reconcilePendingMigrationHistory`) counts a file of `CREATE OR REPLACE FUNCTION` statements as applied when the functions merely exist, and records it without running it. That happened on production with 0521 (MAC-2926). If upstream redefines either function in a later migration, add a new fork migration after it that puts `paperclip-ask` back in the list and ends with the same check. `SKILL.md` drops to about 24K characters: the Heartbeat Procedure and Issue-Thread Interactions move to `references/heartbeat.md` and `references/interactions.md`. Every shipped skill's description is a trigger of 100 characters or fewer, and the full skill's triggers name only rare operations (delegating, subtasks, hiring, routines, approvals, costs), so a run that only asks, waits or closes loads the small skill (owner approved, MAC-1759, filed as MAC-1770). On a rebase conflict, put upstream's new text in whichever file holds that section now

## Upstream

PR [#24503](https://github.com/paperclipai/paperclip/pull/24503), opened 2026-12-11 (owner approved with the feature, MAC-546 / MAC-490)

## Remove when

Upstream `SKILL.md` is no larger than 55,000 characters and links each moved section: `paperclip-skill-utils.test.ts` "keeps SKILL.md small and points to every section moved…" passes on the new tag without this commit

## Removal check

```release-track
{
  "subjects": [
    "Slim the Paperclip skill: move less common workflows to references/extended.md",
    "fix(ci): narrow skill description to string before length checks (#117)"
  ],
  "check": {
    "kind": "test",
    "files": [
      "server/src/__tests__/paperclip-skill-utils.test.ts"
    ],
    "name": "keeps SKILL.md small and points to every section moved to references/extended.md"
  }
}
```

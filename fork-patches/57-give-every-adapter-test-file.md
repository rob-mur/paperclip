# Give every adapter test file a temporary HOME

Bug fix. Every test file in adapter-utils and the adapter packages runs with a temporary `HOME` and `USERPROFILE`, and with tool home variables (`CODEX_HOME`, `CLAUDE_CONFIG_DIR`, `XDG_CONFIG_HOME` and others) cleared, through one vitest setup file, `packages/adapter-utils/vitest.isolated-home.ts`. Before, `cursor-local` `execute-cancel-retry.test.ts` and `pi-local` `execute.bootstrap.test.ts` still ran a real `execute()` against the real home after row 21. Any new adapter test could do the same and remove the device skills in `~/.claude/skills` (MAC-1713, MAC-2227). Owner's word: yes (owner, 2026-12-28, MAC-1713)

## Upstream

[#27673](https://github.com/paperclipai/paperclip/issues/27673), filed upstream 2026-12-28. Fix in [#27674](https://github.com/paperclipai/paperclip/pull/27674)

## Remove when

`vitest-isolated-home.test.ts` "runs each test file with a temporary HOME and no tool home overrides" passes on the new tag without this commit

## Removal check

```release-track
{
  "subjects": [
    "Give every adapter test file a temporary HOME"
  ],
  "check": {
    "kind": "test",
    "files": [
      "packages/adapter-utils/src/vitest-isolated-home.test.ts"
    ],
    "name": "runs each test file with a temporary HOME and no tool home overrides"
  }
}
```

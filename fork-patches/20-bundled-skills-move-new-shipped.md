# Bundled skills move to new shipped files

Bug fix. A bundled skill (such as `paperclip`) moves to the files this build ships when they differ from the company head. The server publishes them as a new system version only when the head is a system version that is the newest non-release revision, and the shipped files match no saved version. A release snapshot or a version that a user or agent published stays the head (MAC-570). Owner's word on 2026-12-10 (MAC-570)

## Upstream

[#24477](https://github.com/paperclipai/paperclip/issues/24477), filed 2026-12-10 (MAC-570); fix in [#24482](https://github.com/paperclipai/paperclip/pull/24482) by another contributor, opened 2026-12-11, not merged. We track it and do not open our own PR (owner, 2026-12-12, MAC-948)

Upstream [#26174](https://github.com/paperclipai/paperclip/pull/26174) (`b81fb509`) moves bundled skills to new shipped files, but without the guards: it also replaces a release head and a head a user published. That is [#26456](https://github.com/paperclipai/paperclip/issues/26456). The owner keeps the patch for its guards (2026-12-20, MAC-1567)

## Remove when

Upstream advances a system-published bundled head to new shipped files and keeps the guards: every "bundled skill upgrades" test in `company-skills-service.test.ts` passes on the new tag without this commit. One test is not enough. With #26174 alone the "publishes shipped files the company never had as the new head, once" test passes and the three guard tests fail

## Removal check

```release-track
{
  "subjects": [
    "fix(skills): bundled skills move to new shipped files"
  ],
  "check": {
    "kind": "test",
    "files": [
      "server/src/__tests__/company-skills-service.test.ts"
    ],
    "name": "bundled skill upgrades"
  }
}
```

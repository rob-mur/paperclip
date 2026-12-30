# Let the SSH queue bridge carry uploads over 580 KB

Bug fix. SSH runs: the queue bridge reads each request file as it is, without a second base64 pass, and its SSH output limit matches the bridge's 10 MiB envelope limit, so agents can upload files over about 580 KB (MAC-501, found on MAC-320). Port of upstream's open fix PR

## Upstream

[#14506](https://github.com/paperclipai/paperclip/issues/14506), open since 2026-09-29; fix in [#14533](https://github.com/paperclipai/paperclip/pull/14533), not merged

## Remove when

The new upstream stable tag contains #14533 or an equal fix: `ssh-fixture.test.ts` "forwards attachment uploads across the SSH queue size boundary…" passes on the new tag without this commit

## Removal check

```release-track
{
  "subjects": [
    "Let the SSH queue bridge carry uploads over 580 KB"
  ],
  "check": {
    "kind": "test",
    "files": [
      "packages/adapter-utils/src/ssh-fixture.test.ts"
    ],
    "name": "forwards attachment uploads across the SSH queue size boundary and recovers after rejection"
  }
}
```

# Fail only the SSH transfer when ssh drops its stdin, not the server (#5)

Bug fix. SSH workspace and archive uploads fail only that transfer when ssh drops its stdin (EPIPE), instead of crashing the server and every run in flight (MAC-400). A directory sync also stops `tar` when ssh exits with an error, so the sync rejects and does not hang (MAC-942). A sync whose ssh or tar is stopped by a signal rejects instead of reporting success, and a dropped stdin rejects with ssh's own error, not a bare `write EPIPE` (Greptile on the upstream PR, MAC-1858)

## Upstream

PR [#24697](https://github.com/paperclipai/paperclip/pull/24697), opened 2026-12-12 (owner approved, MAC-154 / MAC-942), for issue [#11943](https://github.com/paperclipai/paperclip/issues/11943), open since 2026-08-22

## Remove when

Upstream `syncDirectoryToSsh` and the SSH archive upload handle an error on ssh's stdin: `ssh-stdin-epipe.test.ts` passes on the new tag without this commit

## Removal check

```release-track
{
  "subjects": [
    "Fail only the SSH transfer when ssh drops its stdin, not the server (#5)"
  ],
  "check": {
    "kind": "test",
    "files": [
      "packages/adapter-utils/src/ssh-stdin-epipe.test.ts"
    ]
  }
}
```

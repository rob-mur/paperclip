# Share one SSH connection per host for short SSH commands

Bug fix. Short SSH commands (`runSshCommand`) share one SSH connection per host and connection config (`ControlMaster=auto`, `ControlPersist=60`, keepalives every 5 s, socket in a private 0700 directory). Before, each call made a new login; the callback bridge makes several per agent API request, so nine SSH runs made about 10 logins a second, every agent API call waited 2.5–3.5 s, about 1,000 bridge requests timed out in 30 minutes, and the ssh children used about half of the server's CPU (MAC-2368, MAC-2383). Owner's word: yes (owner, 2026-12-22, MAC-2383)

## Upstream

[#22048](https://github.com/paperclipai/paperclip/issues/22048), filed upstream; our evidence comment 2026-12-09 (MAC-316)

## Remove when

Upstream `runSshCommand` reuses one connection: ten sequential calls open at most one new sshd connection on the new tag without this commit

## Removal check

```release-track
{
  "subjects": [
    "Share one SSH connection per host for short SSH commands"
  ],
  "check": {
    "kind": "manual",
    "note": "upstream runSshCommand reuses one SSH connection (#22048): ten sequential calls open at most one sshd connection; our ssh-fixture test skips without sshd and would pass on any tag, so check by hand at the weekly fork check"
  }
}
```

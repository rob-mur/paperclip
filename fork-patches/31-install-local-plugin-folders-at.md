# Install local plugin folders at boot from PAPERCLIP_LOCAL_PLUGIN_AUTOINSTALL

Carried feature. On a self-hosted instance, `PAPERCLIP_LOCAL_PLUGIN_AUTOINSTALL` lists absolute plugin folders, separated by `:`. At each boot, before plugins load, the server installs each folder whose plugin is not installed and marks it `ready`, with no user and no HTTP call, the same way as bundled plugins. A present plugin is left as it is, except that a new version updates the stored manifest and `error` goes back to `ready`; an uninstalled plugin stays uninstalled; a bad folder logs an error and boot goes on. Lets immich-config install `rob.plan-usage` and `rob.gcp-alerts` with no manual step (MAC-959, MAC-960). Owner's word on 2026-12-12 (MAC-960)

## Upstream

[paperclipai/paperclip#25033](https://github.com/paperclipai/paperclip/pull/25033) (owner approved with the feature, MAC-960 / MAC-490)

## Remove when

Upstream installs operator-listed local plugin folders at boot: `local-plugin-autoinstall.test.ts` passes on the new tag without our commit

## Removal check

```release-track
{
  "subjects": [
    "Install local plugin folders at boot from PAPERCLIP_LOCAL_PLUGIN_AUTOINSTALL"
  ],
  "check": {
    "kind": "test",
    "files": [
      "server/src/__tests__/local-plugin-autoinstall.test.ts"
    ]
  }
}
```

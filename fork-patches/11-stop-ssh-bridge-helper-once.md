# Stop the SSH bridge helper once its host is gone

Bug fix. SSH runs: the queue bridge helper holds a host lease. The host worker renews it every 10 s, and the helper exits when it is older than 120 s, so a Paperclip server that dies without a clean shutdown no longer leaves one `paperclip-bridge-server.mjs` per run alive on the host (MAC-357)

## Upstream

[#24636](https://github.com/paperclipai/paperclip/pull/24636), opened 2026-12-12, for issue [#14704](https://github.com/paperclipai/paperclip/issues/14704) (open since 2026-11-01)

## Remove when

Upstream stops or expires the queue bridge helper after the host dies without a clean shutdown: a helper whose host is SIGKILLed exits on its own on the new tag without this commit

## Removal check

```release-track
{
  "subjects": [
    "Stop the SSH bridge helper once its host is gone"
  ],
  "check": {
    "kind": "manual",
    "note": "needs a SIGKILLed host; checked at the weekly fork check"
  }
}
```

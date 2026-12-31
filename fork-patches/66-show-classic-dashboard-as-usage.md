# Show the classic dashboard as Usage in More when Responsibilities is home

Carried feature. With the Areas & Responsibilities dashboard (experimental) on, the Coordinator sidebar's More menu keeps the classic dashboard (`/dashboard`) as "Usage" instead of dropping it, so it has a link and can be pinned. With the setting off, nothing changes. The owner uses it for usage statistics. Owner's word on 2026-12-30 (MAC-3731, MAC-3783), a one-off exception to the maintenance-only freeze

## Upstream

No upstream issue or PR yet: to be offered upstream later, when the owner says so

## Remove when

Upstream shows the classic dashboard in More when Responsibilities is home. Check by hand: on the new tag without this commit, turn on the experimental setting and open More; our test imports a name only this patch adds

## Removal check

```release-track
{
  "subjects": [
    "feat(ui): show the classic dashboard as Usage in More when Responsibilities is home"
  ],
  "check": {
    "kind": "manual",
    "note": "upstream keeps the classic dashboard in More when the Responsibilities dashboard is home; our test imports coordinatorMoreDestinations, which only this patch adds, so check by hand at the weekly fork check"
  }
}
```

# Let an agent with an explicit grant install plugins

Carried feature. Agents can install plugins when an instance admin turns on "Can install plugins" for them; off for every agent by default (MAC-134). The grant counts only while the user who saved it is an instance admin, so invite defaults and plugins cannot open it (MAC-422). Invite defaults drop it and the generic grant writers refuse it, as for row 45 (MAC-3567). A company import never saves it, and only a standard agent key can use it: `skill_test` and `task_bridge` keys get 403. When the run or key has a responsible user, that user must be an instance admin too, and the agent page shows the switch as on only while the grant works (MAC-1725). An agent whose effective trust is not standard (a low-trust review agent, run or task, or a denied policy) gets 403 (MAC-1777). An agent's npm install cannot change or remove a package that is already installed: the loader checks the new lockfile in a staging directory first (MAC-3571). Installs, upgrades and uninstalls write the plugin folder one at a time, so two overlapping agent installs cannot undo each other (MAC-3634). Owner waived the week on 2026-12-08

## Upstream

PR [#24414](https://github.com/paperclipai/paperclip/pull/24414), opened 2026-12-10, for issue [#24238](https://github.com/paperclipai/paperclip/issues/24238)

## Remove when

Upstream lets an agent with an explicit grant install a plugin through the bridge (`POST /api/plugins/install`)

## Removal check

```release-track
{
  "subjects": [
    "Let an agent with an explicit grant install plugins"
  ],
  "check": {
    "kind": "manual",
    "note": "upstream lets an agent with an explicit grant install a plugin through the bridge"
  }
}
```

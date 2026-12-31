# Test the sign-in of remote Claude Runner agents that have no AI connection

Bug fix. A remote Claude agent on the Paperclip Runner never left `verifying` when it signed in through a gateway (`ANTHROPIC_BASE_URL` and a token) or with the host's own login (`homeMode: "preconfigured"`). The environment test only ran `uname`, and the lifecycle check rejects that result. The test now also runs the Claude CLI hello on the target for these two sign-ins. An agent with no sign-in of its own still fails. We need it for Runner agents on free OpenRouter models, which sign in through the relay on dev-1 (MAC-4037).

## Upstream

Issue [#28322](https://github.com/paperclipai/paperclip/issues/28322)

## Remove when

The new upstream stable tag tests these sign-ins itself: the "remote Claude sign-in without a managed connection" tests in `registry.test.ts` pass on the new tag without this commit

## Removal check

```release-track
{
  "subjects": [
    "fix(runner): test the sign-in of remote Claude agents that have no AI connection"
  ],
  "check": {
    "kind": "test",
    "files": [
      "server/src/adapters/registry.test.ts"
    ],
    "name": "remote Claude sign-in without a managed connection"
  }
}
```

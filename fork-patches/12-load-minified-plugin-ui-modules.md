# Load minified plugin UI modules and show load errors in the outlet

Bug fix. Plugin UI slots load minified plugin bundles (`}from"react"`) and show an error, with a link to the plugin's settings, when a module fails to load (PR #2). The rewrite skips strings, template literals, comments and regular expressions, so a bundle with `/from"react"/` still loads (MAC-1955, Greptile on #25037). That includes a regular expression right after the head of an `if`, `while`, `for` or `with`, as in `if(a)/from"react"/.test(b)`; a property with such a name, as in `obj. if(a)/2`, still divides (MAC-4156, Greptile on #25037). The tokenizer is in its own module, `ui/src/plugins/import-specifiers.ts`, so `slots.tsx` stays under 1,000 lines (MAC-1198, Greptile on #25037). Added to the ledger on 2026-12-09 (MAC-357); its commit gets the trailers at the next rebase

## Upstream

PR [#25037](https://github.com/paperclipai/paperclip/pull/25037), opened 2026-12-13 (owner approved, MAC-154 / MAC-945), for issue [#6023](https://github.com/paperclipai/paperclip/issues/6023), open since 2026-05-15

## Remove when

Upstream `rewriteBareSpecifiers` rewrites imports with no whitespace before the specifier: `slots-rewrite.test.ts` "rewrites the bare imports of a minified bundle" passes on the new tag without this commit

## Removal check

```release-track
{
  "subjects": [
    "Load minified plugin UI modules and show load errors in the outlet"
  ],
  "check": {
    "kind": "test",
    "files": [
      "ui/src/plugins/slots-rewrite.test.ts"
    ],
    "name": "rewrites the bare imports of a minified bundle"
  }
}
```

import { afterEach, expect, it } from "vitest";
import { _resetPluginModuleLoader, _rewriteBareSpecifiersForTests as rewrite } from "./slots";

afterEach(() => _resetPluginModuleLoader());

it("rewrites the bare imports of a minified bundle", () => {
  const source = 'import{jsx as e}from"react/jsx-runtime";import{useState as t}from\'react\';export{x}from"@paperclipai/plugin-sdk/ui";import"react-dom";';
  const rewritten = rewrite(source);
  expect(rewritten).not.toMatch(/["'](react|react\/jsx-runtime|react-dom|@paperclipai\/plugin-sdk\/ui)["']/);
  expect(rewritten.match(/from"blob:|from'blob:|import"blob:/g)).toHaveLength(4);
});

it("leaves the same specifier alone outside an import", () => {
  const source = 'const label="react";const kind=transform("react");';
  expect(rewrite(source)).toBe(source);
});

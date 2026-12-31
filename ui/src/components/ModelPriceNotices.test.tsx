// @vitest-environment jsdom
import { act } from "react";
import { createRoot } from "react-dom/client";
import { expect, it } from "vitest";
import { ModelPriceNotices } from "./ModelPriceNotices";

(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

it("names held prices and new models, and shows nothing without them", () => {
  const container = document.createElement("div");
  const root = createRoot(container);
  act(() => root.render(<ModelPriceNotices notices={{ heldModels: ["claude-opus-5-5"], unlistedModels: ["gpt-7-nova"] }} />));
  expect(container.textContent).toContain("Old price kept for claude-opus-5-5");
  expect(container.textContent).toContain("not in the model list: gpt-7-nova");
  act(() => root.render(<ModelPriceNotices notices={{ heldModels: [], unlistedModels: [] }} />));
  expect(container.textContent).toBe("");
  act(() => root.unmount());
});

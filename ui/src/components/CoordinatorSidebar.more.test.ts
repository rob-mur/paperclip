import { describe, expect, it } from "vitest";
import { buildPinnedNavigationItems, coordinatorMoreDestinations } from "./CoordinatorSidebar";

const labelFor = (responsibilitiesHome: boolean, to: string) =>
  coordinatorMoreDestinations(responsibilitiesHome).find((item) => item.to === to)?.label;

describe("coordinatorMoreDestinations", () => {
  it("lists the classic dashboard as Dashboard when Responsibilities is off", () => {
    expect(labelFor(false, "/dashboard")).toBe("Dashboard");
  });

  it("keeps the classic dashboard in More as a pinnable Usage entry when Responsibilities is on", () => {
    expect(labelFor(true, "/dashboard")).toBe("Usage");
    const pinned = buildPinnedNavigationItems(["/dashboard"], [], coordinatorMoreDestinations(true));
    expect(pinned.map(({ key, label }) => ({ key, label }))).toEqual([{ key: "/dashboard", label: "Usage" }]);
  });
});

import { expect, it } from "vitest";
import { isWakeHeld, readActiveWakeHold } from "./wake-hold.js";

const at = Date.parse("2026-12-14T10:00:00.000Z");
const context = (wakeHoldKind: string) => ({ issueId: "issue-1", wakeHoldKind, wakeHoldUntil: "2026-12-14T10:00:00.000Z" });

it.each([["comment", false], ["background", false], ["usage", true]])(
  "PAPERCLIP_WAKE_HOLD=off keeps a saved %s hold: %s", (kind, kept) => {
    const off = { PAPERCLIP_WAKE_HOLD: "off" };
    expect(isWakeHeld(context(kind), at - 1, {})).toBe(true);
    expect(isWakeHeld(context(kind), at - 1, off)).toBe(kept);
    expect(readActiveWakeHold(context(kind), at - 1, off) !== null).toBe(kept);
  });

import { expect, it } from "vitest";
import { mergeCoalescedContextSnapshot } from "./run-preparation.js";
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

it("ends the hold only when the joining wake does not wait", () => {
  const held = { ...context("usage"), usageHold: { lane: "agent" } };
  const incoming = { issueId: "issue-1", wakeReason: "issue_assigned" };
  expect(mergeCoalescedContextSnapshot(held, incoming)).toMatchObject(held);
  const ended = mergeCoalescedContextSnapshot(held, incoming, { endsWakeHold: true });
  for (const key of ["wakeHoldUntil", "wakeHoldKind", "usageHold"]) expect(ended).not.toHaveProperty(key);
});

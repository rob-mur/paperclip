import { describe, expect, it } from "vitest";
import { wakeHoldWaitOf, wakeHoldWaitParts } from "./agent-queue-wait";

describe("wake hold wait", () => {
  const hold = { kind: "comment" as const, until: "2026-12-12T18:53:39.000Z" };

  it("reads the hold only when the server says the run waits for it", () => {
    expect(wakeHoldWaitOf({ cause: "wake_hold", wakeHold: hold })).toBe(hold);
    expect(wakeHoldWaitOf({ cause: "agent_at_capacity", wakeHold: hold })).toBeNull();
    expect(wakeHoldWaitOf(null)).toBeNull();
  });

  it("names the hold and gives its end in the viewer's local time", () => {
    const [kind, until] = wakeHoldWaitParts(hold, "Europe/Paris");
    expect(kind).toBe("Comment hold");
    expect(until).toMatch(/^until 0?7:53\s?PM$|^until 19:53$/);
    expect(wakeHoldWaitParts({ ...hold, kind: "background" }, "Europe/Paris")[0]).toBe("Background hold");
  });
});

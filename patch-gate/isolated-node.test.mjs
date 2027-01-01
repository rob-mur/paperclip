// Needs PATCH_GATE_UNSHARE, so the quality job runs it, not the plan job.
import assert from "node:assert/strict";
import { fork } from "node:child_process";
import { once } from "node:events";
import { mkdtempSync, readlinkSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { fileURLToPath } from "node:url";

// What a runner can do to others: kill(-1) for every process it can see,
// kill(0) for its process group, which includes itself.
for (const { target, exit } of [
  { target: -1, exit: [0, null] },
  { target: 0, exit: [137, null] },
]) {
  test(`kill(${target}) in an isolated runner reaches only its own processes`, async (t) => {
    const dir = mkdtempSync(path.join(os.tmpdir(), "isolated-node-"));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    const script = path.join(dir, "kill.mjs");
    // It kills only after it has seen that its namespace is not ours and that
    // its process group is not from outside (the kernel then shows group 0).
    writeFileSync(script, `
      import { spawn } from "node:child_process";
      import { readFileSync, readlinkSync } from "node:fs";
      const group = readFileSync("/proc/self/stat", "utf8").split(") ")[1].split(" ")[2];
      const isolated = readlinkSync("/proc/self/ns/pid") !== process.argv[2] && group !== "0";
      spawn("sleep", ["60"]).on("exit", () => process.disconnect());
      process.send({ isolated }, () => isolated ? process.kill(${target}, "SIGKILL") : process.exit(1));
    `);
    const child = fork(script, [readlinkSync("/proc/self/ns/pid")], {
      execPath: fileURLToPath(new URL("./isolated-node", import.meta.url)),
      execArgv: [],
    });
    const exited = once(child, "exit");
    const [message] = await Promise.race([once(child, "message"), exited]);
    assert.deepEqual(message, { isolated: true });
    assert.deepEqual(await exited, exit);
  });
}

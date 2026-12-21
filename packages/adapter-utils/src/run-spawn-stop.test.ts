import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import {
  clearRunProcessSpawnStop,
  RunStoppedBeforeSpawnError,
  runChildProcess,
  runningProcesses,
  stopRunProcessSpawn,
} from "./server-utils.js";

const usedRunIds: string[] = [];

function newRunId() {
  const runId = `spawn-stop-${randomUUID()}`;
  usedRunIds.push(runId);
  return runId;
}

afterEach(() => {
  for (const runId of usedRunIds.splice(0)) clearRunProcessSpawnStop(runId);
});

async function exists(filePath: string) {
  return fs.access(filePath).then(() => true, () => false);
}

function markerChild(markerPath: string) {
  return [
    "-e",
    "require('node:fs').writeFileSync(process.argv[1], 'spawned'); setTimeout(() => {}, 30000);",
    markerPath,
  ];
}

describe("runChildProcess spawn stop", () => {
  it("does not spawn a run that was stopped before the launch began", async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "spawn-stop-"));
    const marker = path.join(dir, "spawned");
    const runId = newRunId();
    let spawned = false;

    stopRunProcessSpawn(runId, "Cancelled by control plane");
    const launch = runChildProcess(runId, process.execPath, markerChild(marker), {
      cwd: dir,
      env: {},
      timeoutSec: 10,
      graceSec: 1,
      onLog: async () => {},
      onSpawn: async () => {
        spawned = true;
      },
    });

    await expect(launch).rejects.toBeInstanceOf(RunStoppedBeforeSpawnError);
    expect(spawned).toBe(false);
    expect(runningProcesses.has(runId)).toBe(false);
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(await exists(marker)).toBe(false);
  });

  it("does not spawn when the stop lands while the spawn target is still being prepared", async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "spawn-stop-"));
    const marker = path.join(dir, "spawned");
    const runId = newRunId();
    let spawned = false;

    const launch = runChildProcess(runId, process.execPath, markerChild(marker), {
      cwd: dir,
      env: {},
      timeoutSec: 10,
      graceSec: 1,
      onLog: async () => {},
      onSpawn: async () => {
        spawned = true;
      },
    });
    // The launch has started and is resolving its spawn target; the stop lands now.
    stopRunProcessSpawn(runId, "Cancelled by control plane");

    await expect(launch).rejects.toBeInstanceOf(RunStoppedBeforeSpawnError);
    expect(spawned).toBe(false);
    expect(runningProcesses.has(runId)).toBe(false);
    await new Promise((resolve) => setTimeout(resolve, 200));
    expect(await exists(marker)).toBe(false);
  });

  it("ends a child that was already spawned when the stop lands", async () => {
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), "spawn-stop-"));
    const marker = path.join(dir, "spawned");
    const runId = newRunId();
    let markSpawned: () => void = () => {};
    const spawnedPromise = new Promise<void>((resolve) => {
      markSpawned = resolve;
    });

    const launch = runChildProcess(runId, process.execPath, markerChild(marker), {
      cwd: dir,
      env: {},
      timeoutSec: 30,
      graceSec: 1,
      onLog: async () => {},
      onSpawn: async () => {
        markSpawned();
      },
    });
    await spawnedPromise;

    stopRunProcessSpawn(runId, "Cancelled by control plane");

    const result = await launch;
    expect(result.timedOut).toBe(false);
    expect(result.signal).toBe("SIGTERM");
    expect(runningProcesses.has(runId)).toBe(false);
  }, 15_000);
});

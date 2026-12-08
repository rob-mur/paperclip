import { spawn, spawnSync } from "node:child_process";
import { randomUUID } from "node:crypto";
import { chmod, mkdtemp, rm, stat, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";

const { remoteSignal } = vi.hoisted(() => ({ remoteSignal: vi.fn(async () => true) }));

vi.mock("./ssh.js", async () => {
  const actual = await vi.importActual<typeof import("./ssh.js")>("./ssh.js");
  return {
    ...actual,
    buildSshSpawnTarget: vi.fn(async () => ({
      command: "ssh",
      args: [],
      stdinPrefix: "",
      cleanup: async () => {},
      remoteSignal,
    })),
  };
});

import { buildSshRemoteSignalScript, buildSshRunStopScript, buildSshSpawnTarget } from "./ssh.js";
import { runChildProcess } from "./server-utils.js";

const spec = {
  host: "ssh.example.test", port: 22, username: "ssh-user", remoteCwd: "/tmp", remoteWorkspacePath: "/tmp",
  privateKey: null, knownHosts: null, strictHostKeyChecking: true,
};
const SSH_STDIN_COMMAND = "IFS= read -r b64 || exit 125; cmd=$(printf '%s' \"$b64\" | base64 -d) || exit 125; eval \"$cmd\"";

function isAlive(pid: number) {
  try { process.kill(pid, 0); return true; } catch { return false; }
}

const tempDirs: string[] = [];
afterEach(async () => {
  remoteSignal.mockClear();
  await Promise.all(tempDirs.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});

describe.skipIf(process.platform === "win32")("SSH remote process-group stop", () => {
  it("runs the remote command in its own process group, keeps stdin, and stops the whole group", async () => {
    const actual = await vi.importActual<typeof import("./ssh.js")>("./ssh.js");
    const home = await mkdtemp(path.join(os.tmpdir(), "pc-ssh-stop-"));
    tempDirs.push(home);
    const target = await actual.buildSshSpawnTarget({
      spec: { ...spec, remoteCwd: home },
      command: "sh",
      args: ["-c", "sleep 300 & echo \"bg:$!\"; read -r line; echo \"stdin:$line\"; wait"],
      env: { FOO: "bar" },
    });
    await target.cleanup();
    const script = Buffer.from(target.stdinPrefix.trim(), "base64").toString("utf8");
    const pidFile = script.match(/paperclip_pgid_file=("[^"]+")/)?.[1];
    expect(pidFile).toMatch(/paperclip-run-[0-9a-f-]+\.pgid"$/);
    expect(script).toContain("setsid");

    // Stand in for sshd: run the wrapper the way the remote `sh -c` does.
    const env = { ...process.env, HOME: home, TMPDIR: home };
    const child = spawn("sh", ["-c", SSH_STDIN_COMMAND], { env, stdio: ["pipe", "pipe", "inherit"] });
    let out = "";
    child.stdout.on("data", (chunk) => { out += String(chunk); });
    child.stdin.end(`${target.stdinPrefix}hello from stdin\n`);
    const exited = new Promise<number | null>((resolve) => child.on("close", (code) => resolve(code)));
    await vi.waitFor(() => expect(out).toContain("stdin:hello from stdin"), { timeout: 5_000 });
    const bgPid = Number(out.match(/bg:(\d+)/)?.[1]);
    expect(isAlive(bgPid)).toBe(true);

    const stopped = spawnSync("sh", ["-c", buildSshRemoteSignalScript(pidFile!, "SIGTERM")], { env });
    expect(stopped.status).toBe(0);
    expect(await exited).toBe(143);
    await vi.waitFor(() => expect(isAlive(bgPid)).toBe(false), { timeout: 5_000 });
    // The wrapper removed its pidfile; a second stop is a safe no-op.
    await expect(stat(pidFile!.slice(1, -1).replace("${TMPDIR:-/tmp}", home))).rejects.toThrow();
    expect(spawnSync("sh", ["-c", buildSshRemoteSignalScript(pidFile!, "SIGKILL")], { env }).status).toBe(0);
  });

  it("signals the remote target when terminal-result cleanup stops an SSH run", async () => {
    const bin = await mkdtemp(path.join(os.tmpdir(), "pc-fake-ssh-"));
    tempDirs.push(bin);
    // A fake `ssh` client that prints a terminal result and then lingers.
    await writeFile(path.join(bin, "ssh"), "#!/bin/sh\necho '{\"type\":\"result\"}'\nexec sleep 30\n");
    await chmod(path.join(bin, "ssh"), 0o755);

    const result = await runChildProcess(randomUUID(), "claude", [], {
      cwd: process.cwd(),
      env: { PATH: `${bin}:${process.env.PATH ?? ""}` },
      timeoutSec: 0,
      graceSec: 1,
      onLog: async () => {},
      terminalResultCleanup: { graceMs: 50, hasTerminalResult: ({ stdout }) => stdout.includes('"type":"result"') },
      remoteExecution: spec,
    });

    expect(vi.mocked(buildSshSpawnTarget)).toHaveBeenCalled();
    expect(remoteSignal).toHaveBeenCalledWith("SIGTERM");
    expect(result.terminalResultCleanup).toMatchObject({ terminalResultSeen: true, stopped: true });
  });

  it.skipIf(process.platform !== "linux")(
    "kills every remote process tagged with the run id, including ones that left the group, and confirms none remain",
    async () => {
      const runId = randomUUID();
      const otherRunId = randomUUID();
      const { PAPERCLIP_RUN_ID: _ignored, ...baseEnv } = process.env;
      // The agent, a background shell in its group, and one that escaped with setsid.
      const agent = spawn("sh", ["-c", "sleep 300 & echo \"bg:$!\"; setsid sleep 300 & echo \"escaped:$!\"; wait"], {
        env: { ...baseEnv, PAPERCLIP_RUN_ID: runId }, stdio: ["ignore", "pipe", "inherit"],
      });
      const other = spawn("sleep", ["300"], { env: { ...baseEnv, PAPERCLIP_RUN_ID: otherRunId }, stdio: "ignore" });
      try {
        let out = "";
        agent.stdout.on("data", (chunk) => { out += String(chunk); });
        await vi.waitFor(() => expect(out).toMatch(/escaped:\d+/), { timeout: 5_000 });
        const tagged = [agent.pid!, Number(out.match(/bg:(\d+)/)?.[1]), Number(out.match(/escaped:(\d+)/)?.[1])];
        // setsid may fork; give the escaped sleep a moment to exec.
        await new Promise((resolve) => setTimeout(resolve, 100));

        const stopped = spawnSync("sh", ["-c", buildSshRunStopScript(runId)], { env: baseEnv, encoding: "utf8" });
        expect(stopped.status).toBe(0);
        expect(stopped.stdout).toContain("paperclip-run-stopped");
        await vi.waitFor(() => expect(tagged.filter(isAlive)).toEqual([]), { timeout: 5_000 });
        expect(isAlive(other.pid!)).toBe(true);
        // Nothing left: a second check still confirms the stop.
        const again = spawnSync("sh", ["-c", buildSshRunStopScript(runId)], { env: baseEnv, encoding: "utf8" });
        expect(again.status).toBe(0);
        expect(again.stdout).toContain("paperclip-run-stopped");
      } finally {
        agent.kill("SIGKILL");
        other.kill("SIGKILL");
      }
    },
  );

  it("does not confirm a stop when it cannot read process environments", () => {
    const script = buildSshRunStopScript(randomUUID()).replaceAll("/proc", "/nonexistent-proc");
    const result = spawnSync("sh", ["-c", script], { encoding: "utf8" });
    expect(result.status).not.toBe(0);
    expect(result.stdout).not.toContain("paperclip-run-stopped");
  });

  it("rejects a run id that is not a UUID", () => {
    expect(() => buildSshRunStopScript("x'; rm -rf / #")).toThrow();
  });
});

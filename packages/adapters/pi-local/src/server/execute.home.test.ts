import { chmod, lstat, mkdir, mkdtemp, readlink, rm, symlink } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const { runChildProcess, ensureCommandResolvable, resolveCommandForLogs, fakeHome } = vi.hoisted(() => ({
  fakeHome: { dir: "" },
  runChildProcess: vi.fn(async () => ({
    exitCode: 0,
    signal: null,
    timedOut: false,
    stdout: "",
    stderr: "",
    pid: 1,
    startedAt: new Date().toISOString(),
  })),
  ensureCommandResolvable: vi.fn(async () => undefined),
  resolveCommandForLogs: vi.fn(async () => "pi"),
}));

vi.mock("node:os", async () => {
  const actual = await vi.importActual<typeof import("node:os")>("node:os");
  const homedir = () => fakeHome.dir;
  return { ...actual, homedir, default: { ...actual, homedir } };
});

vi.mock("@paperclipai/adapter-utils/server-utils", async () => {
  const actual = await vi.importActual<typeof import("@paperclipai/adapter-utils/server-utils")>(
    "@paperclipai/adapter-utils/server-utils",
  );
  return {
    ...actual,
    ensureCommandResolvable,
    resolveCommandForLogs,
    runChildProcess,
  };
});

vi.mock("./models.js", async () => {
  const actual = await vi.importActual<typeof import("./models.js")>("./models.js");
  return {
    ...actual,
    ensurePiModelConfiguredAndAvailable: vi.fn(async () => undefined),
  };
});

import { execute } from "./execute.js";

const repoRoot = path.resolve(import.meta.dirname, "../../../../..");

async function runPi(cwd: string): Promise<string[]> {
  const logs: string[] = [];
  await execute({
    runId: "run-home",
    agent: {
      id: "agent-1",
      companyId: "company-1",
      name: "Pi Builder",
      adapterType: "pi_local",
      adapterConfig: {},
    },
    runtime: {
      sessionId: null,
      sessionParams: null,
      sessionDisplayId: null,
      taskKey: null,
    },
    config: {
      command: "pi",
      model: "deepseek/deepseek-chat",
      cwd,
      timeoutSec: 30,
      graceSec: 5,
    },
    context: {
      issueId: "issue-1",
      wakeReason: "manual",
      paperclipWake: null,
    },
    onLog: async (_stream: string, chunk: string) => {
      logs.push(chunk);
    },
    onMeta: async () => undefined,
    onSpawn: async () => undefined,
  } as unknown as Parameters<typeof execute>[0]);
  return logs;
}

function lastPiArgs(): string[] {
  const call = runChildProcess.mock.calls.at(-1) as unknown as [string, string, string[]];
  return call[2];
}

describe("pi-local adapter: home directories", () => {
  let home: string;
  let skillsDir: string;

  beforeEach(async () => {
    home = await mkdtemp(path.join(os.tmpdir(), "paperclip-pi-home-"));
    skillsDir = path.join(home, ".pi", "agent", "skills");
    fakeHome.dir = home;
    vi.stubEnv("HOME", home);
    runChildProcess.mockClear();
  });

  afterEach(async () => {
    vi.unstubAllEnvs();
    await chmod(skillsDir, 0o755).catch(() => undefined);
    await rm(home, { recursive: true, force: true });
  });

  it("injects skills and keeps sessions under the HOME set at run time", async () => {
    const logs = await runPi(home);

    expect(logs).toContain(`[paperclip] Injected Pi skill "paperclip" into ${skillsDir}\n`);
    expect((await lstat(path.join(skillsDir, "paperclip"))).isSymbolicLink()).toBe(true);

    const args = lastPiArgs();
    expect(args[args.indexOf("--skill") + 1]).toBe(skillsDir);
    const sessionFile = args[args.indexOf("--session") + 1];
    expect(path.dirname(sessionFile)).toBe(path.join(home, ".pi", "paperclips"));
    expect(path.basename(sessionFile)).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}-\d{2}-\d{2}-\d{3}Z-agent-1\.jsonl$/);
    expect((await lstat(path.dirname(sessionFile))).isDirectory()).toBe(true);
  });

  it("repairs a broken skill link in the Pi skills dir", async () => {
    await mkdir(skillsDir, { recursive: true });
    await symlink(path.join(home, "missing"), path.join(skillsDir, "paperclip"));

    const logs = await runPi(home);

    expect(logs).toContain(`[paperclip] Repaired Pi skill "paperclip" into ${skillsDir}\n`);
    expect(await readlink(path.join(skillsDir, "paperclip"))).not.toBe(path.join(home, "missing"));
  });

  it("removes a maintainer-only skill link from the Pi skills dir", async () => {
    await mkdir(skillsDir, { recursive: true });
    await symlink(path.join(repoRoot, ".agents", "skills", "release"), path.join(skillsDir, "release"));

    const logs = await runPi(home);

    expect(logs).toContain(`[paperclip] Removed maintainer-only Pi skill "release" from ${skillsDir}\n`);
    await expect(lstat(path.join(skillsDir, "release"))).rejects.toThrow();
  });

  it("logs a skill that it cannot link into the Pi skills dir", async () => {
    await mkdir(skillsDir, { recursive: true });
    await chmod(skillsDir, 0o555);

    const logs = await runPi(home);

    expect(
      logs.some((line) => line.startsWith(`[paperclip] Failed to inject Pi skill "paperclip" into ${skillsDir}: `)),
    ).toBe(true);
  });
});

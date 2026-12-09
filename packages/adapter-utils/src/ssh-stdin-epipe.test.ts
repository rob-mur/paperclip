import { chmod, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, expect, it } from "vitest";
import { createSshCommandManagedRuntimeRunner, syncDirectoryToSsh, type SshRemoteExecutionSpec } from "./ssh.js";

// An ssh client that the server dropped before key exchange: it closes stdin
// and exits 255, so the next write into its stdin fails with EPIPE (MAC-400).
const DROPPED_SSH = `#!/bin/sh
exec 0<&-
echo "kex_exchange_identification: read: Connection reset by peer" >&2
exit 255
`;

const spec: SshRemoteExecutionSpec = {
  host: "fixture.invalid", username: "fixture", port: 22,
  remoteCwd: "/remote", remoteWorkspacePath: "/remote",
  privateKey: null, knownHosts: null, strictHostKeyChecking: false,
};

let directory: string;
let originalPath: string | undefined;

beforeEach(async () => {
  directory = await mkdtemp(path.join(os.tmpdir(), "ssh-stdin-epipe-"));
  await writeFile(path.join(directory, "ssh"), DROPPED_SSH);
  await chmod(path.join(directory, "ssh"), 0o755);
  // Bigger than a pipe buffer, so a write must hit the closed stdin.
  await writeFile(path.join(directory, "payload.bin"), Buffer.alloc(4 * 1024 * 1024, 1));
  originalPath = process.env.PATH;
  process.env.PATH = `${directory}${path.delimiter}${originalPath ?? ""}`;
});

afterEach(async () => {
  process.env.PATH = originalPath;
  await rm(directory, { recursive: true, force: true });
});

it.each([
  ["directory sync", () => syncDirectoryToSsh({ spec, localDir: directory, remoteDir: "/remote" })],
  ["archive upload", () => createSshCommandManagedRuntimeRunner({ spec, fileSync: true }).syncIn!([{
    operationId: "upload",
    files: [{ kind: "file", sourcePath: path.join(directory, "payload.bin"), targetPath: "/remote/payload.bin" }],
  }])],
])("rejects the %s when ssh drops its stdin, without an unhandled EPIPE", async (_name, transfer) => {
  await expect(transfer()).rejects.toThrow();
}, 20_000);

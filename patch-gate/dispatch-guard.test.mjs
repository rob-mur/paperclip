import assert from "node:assert/strict";
import { test } from "node:test";
import { blockingRuns } from "./dispatch-guard-lib.mjs";

const run = (id, path, status = "in_progress") => ({ id, path, status, html_url: `https://x/${id}` });

test("an older gate run that is queued or in progress blocks a dispatch", () => {
  const runs = [run(5, ".github/workflows/patch-gate.yml", "queued"), run(6, ".github/workflows/patch-gate.yml")];
  assert.deepEqual(blockingRuns(runs, 10).map((r) => r.id), [5, 6]);
});

test("an older release or main track run blocks a dispatch, since each runs the gate", () => {
  const runs = [run(3, ".github/workflows/release-track.yml"), run(4, ".github/workflows/main-track.yml@refs/heads/ci/patch-gate")];
  assert.deepEqual(blockingRuns(runs, 10).map((r) => r.id), [3, 4]);
});

test("the run itself and newer runs do not block, so the oldest of simultaneous dispatches goes ahead", () => {
  const runs = [run(10, ".github/workflows/patch-gate.yml"), run(11, ".github/workflows/patch-gate.yml", "queued")];
  assert.deepEqual(blockingRuns(runs, 10), []);
});

test("finished runs and other workflows do not block", () => {
  const runs = [run(1, ".github/workflows/patch-gate.yml", "completed"), run(2, ".github/workflows/pr.yml")];
  assert.deepEqual(blockingRuns(runs, 10), []);
});

// Loaded with `node --import` in a base rerun with the stack's files
// (run-lane.mjs --files-from). It makes vitest start the files in the order
// the stack's lane started them.
//
// Why: the stack lane runs through vitest's CLI, whose sequencer sorts the
// files (largest or slowest first). The base rerun runs through upstream's
// scripts/ci/run-selected-vitest.mjs, which never loads the file sizes, so the
// same sequencer leaves the files in glob order. A test that gets slower late
// in a lane then passed early on base and timed out late on the stack, and
// the gate blamed the patches (MAC-1783, run 50258224202, server-6of8).
//
// It only acts in the process that runs run-selected-vitest.mjs and only when
// PAPERCLIP_GATE_FILE_ORDER names a JSON list of repo-relative files. It
// replaces vitest's BaseSequencer.sort, a public export of vitest/node.

import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { pathToFileURL } from "node:url";

// Specifications in `order` first, in that order; the rest after, in their
// original order.
export function orderSpecs(specs, order, root) {
  const rank = new Map(order.map((file, index) => [path.resolve(root, file), index]));
  const at = (spec) => rank.get(spec.moduleId) ?? order.length;
  return specs
    .map((spec, index) => ({ spec, index }))
    .sort((a, b) => at(a.spec) - at(b.spec) || a.index - b.index)
    .map(({ spec }) => spec);
}

const orderFile = process.env.PAPERCLIP_GATE_FILE_ORDER;
if (orderFile && /[\\/]run-selected-vitest\.mjs$/.test(process.argv[1] ?? "")) {
  const order = JSON.parse(readFileSync(orderFile, "utf8"));
  const root = process.cwd();
  const vitestNode = createRequire(path.join(root, "package.json")).resolve("vitest/node");
  const { BaseSequencer } = await import(pathToFileURL(vitestNode).href);
  BaseSequencer.prototype.sort = async function sortByStackOrder(files) {
    return orderSpecs(files, order, root);
  };
  console.log(`patch-gate: vitest runs ${order.length} files in the stack lane's order`);
}

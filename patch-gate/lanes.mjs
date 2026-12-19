// The lanes the gate runs on every tree. Each lane mirrors one job (or one
// matrix shard) of upstream's PR CI, .github/workflows/pr-trusted.yml, using
// the GitHub-hosted matrix that upstream uses when it routes to ubuntu-latest.
//
// Changing this file changes the base cache key, so cached base results are
// never compared against a different set of lanes.

// `selection` names the group and project of upstream's test selection
// manifest (scripts/ci/test-selection-manifest.mjs) for a sharded lane. With
// it the gate can rerun the lane on base with the files the stack ran in that
// shard (MAC-1403).
const shards = (prefix, task, count, selection) =>
  Array.from({ length: count }, (_, index) => ({
    id: `${prefix}-${index + 1}of${count}`,
    kind: "task",
    task,
    args: ["--shard-index", String(index), "--shard-count", String(count)],
    selection,
  }));

export const LANES = [
  // pr-trusted.yml job "policy": upstream's static source checks. Upstream has
  // no linter, so these are the lint-like checks the gate scopes to our lines.
  { id: "policy", kind: "policy", fullHistory: true },
  // pr-trusted.yml job "typecheck_release_registry".
  { id: "typecheck", kind: "command", command: ["node", "scripts/ci-typecheck-lane.mjs"], rust: true },
  // pr-trusted.yml job "general_tests", hosted matrix.
  ...shards("server", "ci:server", 8, { group: "general-server-without-chat", project: "@paperclipai/server" }),
  { id: "chat", kind: "task", task: "ci:chat", args: ["--shard-index", "0", "--shard-count", "1"] },
  { id: "workspaces-a", kind: "task", task: "ci:workspaces-a", args: ["--shard-index", "0", "--shard-count", "1"] },
  { id: "workspaces-b", kind: "task", task: "ci:workspaces-b", args: ["--shard-index", "0", "--shard-count", "1"] },
  { id: "workspaces-c", kind: "task", task: "ci:db", args: [] },
  // pr-trusted.yml job "verify_serialized_server", hosted matrix.
  ...shards("serialized", "ci:serialized", 4, { group: "serialized", project: "@paperclipai/server" }),
];

// Upstream's test selection manifest that runs, as one shard, the vitest
// files another tree ran in this lane. The gate uses it for a base rerun with
// the stack's files and for each bisect probe of a sharded lane. Files missing from this checkout (test
// files the patches add) are dropped. Upstream checks the manifest against
// HEAD and fails the lane if a file belongs to another lane.
// `order` is the files in the order the other tree started them (its
// `fileOrder`), with files it has no start time for last; null when the other
// tree's result has no `fileOrder`.
export function selectionManifest(lane, source, { head, exists }) {
  if (!lane.selection) throw new Error(`lane ${lane.id} has no test selection`);
  // A file the run stalled in has no result but ran there too, so a bisect
  // probe of a stalled lane still runs it (MAC-1838).
  const ran = [
    ...new Set([
      ...Object.keys(source.checks)
        .filter((id) => id.startsWith("file:vitest|"))
        .map((id) => id.slice("file:vitest|".length)),
      ...(source.stalled ?? []),
    ]),
  ].sort();
  const files = ran.filter(exists);
  if (files.length === 0) throw new Error(`no ${lane.id} files of ${source.tree} exist here`);
  const started = source.fileOrder ? source.fileOrder.filter((file) => files.includes(file)) : null;
  return {
    manifest: { version: 1, head, lanes: { [lane.selection.group]: { shards: [{ [lane.selection.project]: files }] } } },
    dropped: ran.filter((file) => !files.includes(file)),
    order: started && [...started, ...files.filter((file) => !started.includes(file))],
  };
}

// Policy steps from pr-trusted.yml job "policy", in upstream's order. Each is a
// bash snippet run from the tree root. $GATE_BASE_SHA and $GATE_TREE_SHA stand
// in for the PR base and head SHAs.
export const POLICY_CHECKS = [
  { id: "migration-order", run: 'node .github/scripts/check-pr-migration-order.mjs "$GATE_BASE_SHA" "$GATE_TREE_SHA"' },
  { id: "docker-deps-stage", run: 'node ./scripts/check-docker-deps-stage.mjs && node "$CI_NODE_TEST" ./scripts/docker-deps-postinstall.test.mjs' },
  { id: "node-version", run: "pnpm check:node-version" },
  { id: "no-git-push", run: "node ./scripts/check-no-git-push.mjs" },
  { id: "no-git-push-test", run: 'node "$CI_NODE_TEST" ./scripts/check-no-git-push.test.mjs' },
  { id: "module-boundaries", run: "pnpm check:module-boundaries" },
  { id: "module-boundaries-test", run: 'node "$CI_NODE_TEST" ./scripts/check-module-boundaries.test.mjs' },
  { id: "query-error-rendering", run: "node scripts/check-query-error-rendering.mjs --enforce --summary" },
  { id: "query-error-rendering-test", run: "node --test ./scripts/check-query-error-rendering.test.mjs" },
  { id: "quality-gate-scripts-test", run: "node \"$CI_NODE_TEST\" '.github/scripts/tests/*.test.mjs'" },
  {
    id: "server-shard-partition-test",
    run: 'tests=(./scripts/__tests__/run-vitest-stable-shard.test.mjs); if [[ -f ./scripts/__tests__/run-vitest-stable-pr-mode.test.mjs ]]; then tests+=(./scripts/__tests__/run-vitest-stable-pr-mode.test.mjs); fi; node "$CI_NODE_TEST" "${tests[@]}"',
  },
  { id: "e2e-shard-partition-test", run: 'node "$CI_NODE_TEST" ./scripts/__tests__/e2e-shard.test.mjs' },
  {
    id: "test-budget",
    run: 'if [[ -f ./scripts/check-test-budget.mjs ]]; then node ./scripts/check-test-budget.mjs --base "$GATE_BASE_SHA"; fi; if [[ -f ./scripts/check-test-budget.test.mjs ]]; then node "$CI_NODE_TEST" ./scripts/check-test-budget.test.mjs; fi',
  },
  {
    id: "release-verify-wiring-test",
    run: 'tests=(./scripts/__tests__/release-verify-workflow.test.mjs ./scripts/__tests__/eval-schedule-monitor.test.mjs ./scripts/__tests__/prepare-runner-release-image.test.mjs ./scripts/cloud-source-verification.test.mjs ./scripts/cloud-readiness-runner-loss.test.mjs ./scripts/standard-image-contract.test.mjs ./scripts/reuse-canary-image.test.mjs); for test in ./scripts/github-actions-rate-limit.test.mjs ./scripts/docker-image-metadata.test.mjs ./scripts/verify-canary-provenance.test.mjs; do if [[ -f "$test" ]]; then tests+=("$test"); fi; done; node "$CI_NODE_TEST" "${tests[@]}"',
  },
  {
    id: "merge-queue-wiring-test",
    run: 'tests=(); for test in ./scripts/merge-group-image.test.mjs ./scripts/__tests__/merge-queue-checks-workflow.test.mjs; do if [[ -f "$test" ]]; then tests+=("$test"); fi; done; if (( ${#tests[@]} > 0 )); then node "$CI_NODE_TEST" "${tests[@]}"; fi',
  },
  { id: "standalone-build-concurrency-test", run: 'node "$CI_NODE_TEST" ./scripts/__tests__/build-standalone-concurrency.test.mjs' },
  { id: "release-package-manifest", run: "node ./scripts/release-package-map.mjs check" },
  {
    id: "release-package-bootstrap",
    run: 'mapfile -t changed_paths < <(git diff --name-only "$GATE_BASE_SHA...$GATE_TREE_SHA"); PAPERCLIP_RELEASE_BOOTSTRAP_BASE_SHA="$GATE_BASE_SHA" node ./scripts/check-release-package-bootstrap.mjs "${changed_paths[@]}"',
  },
  { id: "dependency-resolution", run: "pnpm install --resolution-only --ignore-scripts --no-frozen-lockfile" },
];

// What the gate does not run, and why. Printed in every summary.
export const SKIPPED = [
  { what: "pr-trusted.yml: policy step \"Block untrusted lockfile edits\"", why: "needs the PR author and event; not a code check" },
  { what: "pr-trusted.yml: test_selection", why: "the gate always runs every test, never a diff-selected subset" },
  { what: "pr-trusted.yml: build", why: "heavy (full build with the Rust runner binary)" },
  { what: "pr-trusted.yml: docker_context_integrity", why: "heavy (Docker build context)" },
  { what: "pr-trusted.yml: sandbox_provider_tests", why: "runner/sandbox workflow" },
  { what: "pr-trusted.yml: verify_runner_e2e_support", why: "runner workflow" },
  { what: "pr-trusted.yml: verify_paperclip_runner", why: "runner workflow (Rust build and native-runner tests)" },
  { what: "pr-trusted.yml: canary_dry_run", why: "release workflow" },
  { what: "pr-trusted.yml: e2e_shards, e2e", why: "heavy e2e (Playwright)" },
  { what: "e2e.yml, runner-*.yml, release*.yml, *evals*.yml, docker*.yml, storybook-*.yml and the other non-PR workflows", why: "heavy e2e, eval, runner and release workflows" },
];

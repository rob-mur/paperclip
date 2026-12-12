// Which runs stop a dispatched gate from starting. GitHub Free runs at most 20
// jobs at a time for the whole account, and one gate fans out to about 40
// lane jobs, so two gates at once starve every other workflow (MAC-969).

// Each of these workflows runs the gate's lanes.
export const GATE_WORKFLOWS = ["patch-gate.yml", "release-track.yml", "main-track.yml"];
export const ACTIVE_STATUSES = ["queued", "in_progress", "waiting", "pending", "requested"];

const workflowFile = (path) => path.split("@")[0].split("/").pop();

// Runs older than selfId that run the gate and have not finished. Only older
// runs count, so of two dispatches at the same moment the older one goes ahead.
export function blockingRuns(runs, selfId) {
  return runs.filter(
    (run) => run.id < selfId && ACTIVE_STATUSES.includes(run.status) && GATE_WORKFLOWS.includes(workflowFile(run.path ?? "")),
  );
}

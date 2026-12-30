// The ledger on rob/patches: PATCHES.md has the rules, and each patch has its
// own file in fork-patches/, so two patch PRs never edit the same lines. It is
// ours, never goes upstream and is not part of a patch.
export const LEDGER = "PATCHES.md";
export const LEDGER_DIR = "fork-patches";

export const isLedger = (file) => file === LEDGER || file.startsWith(`${LEDGER_DIR}/`);

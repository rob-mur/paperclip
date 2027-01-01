// Preloaded into Stryker. It forks its test runners with process.execPath and
// has no option for another executable.
import { fileURLToPath } from "node:url";

process.execPath = fileURLToPath(new URL("./isolated-node", import.meta.url));

import { resolve } from "node:path";

/**
 * `data/memory` under the process root, like the default `data/agents.db`.
 * Never worked out from `--agents`, so a sandbox's agents folder cannot
 * move notes; sandboxes pass their own root.
 */
export const defaultMemoryRoot = () => resolve("data", "memory");

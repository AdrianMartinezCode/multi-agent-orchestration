// Code tools several agents offer (ADR 0086), built on shared/repo.ts.
// Both only read, so a retried turn running them again is harmless.
import type { AgentTool } from "../../src/sdk/agent.ts";
import { repoCommands, repoDir, repoOutline } from "./repo.ts";

const PATH = {
  type: "string",
  description:
    "Absolute path of the repo: your current working directory, the worktree of the task's repo.",
};

/** The repo's install, test, typecheck, lint and build commands. */
export const repoCommandsTool: AgentTool = {
  name: "repo_commands",
  description:
    "Lists the commands a repo declares for install, test, typecheck, lint and build, read from package.json, pyproject.toml, Cargo.toml, go.mod and the Makefile. Use it first, instead of reading each manifest.",
  parameters: {
    type: "object",
    properties: { path: PATH },
    required: ["path"],
  },
  run: (args) => repoCommands(repoDir(args.path)),
};

/** File counts per folder and extension, and the key files. */
export const repoOutlineTool: AgentTool = {
  name: "repo_outline",
  description:
    "Outlines a repo: its key files (README, CLAUDE.md, manifests), how many tracked files each folder holds, and the main file types. Use it first on an unfamiliar repo to decide where to look.",
  parameters: {
    type: "object",
    properties: {
      path: PATH,
      depth: {
        type: "integer",
        minimum: 1,
        maximum: 4,
        description: "Folder levels to count (default 2).",
      },
    },
    required: ["path"],
  },
  run: (args) =>
    repoOutline(
      repoDir(args.path),
      typeof args.depth === "number"
        ? Math.min(4, Math.max(1, Math.trunc(args.depth)))
        : 2,
    ),
};

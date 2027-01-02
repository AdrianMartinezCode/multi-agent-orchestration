// `pnpm sandbox:ui [port] [minutes]` (ADR 0101): the live demo page
// (`pnpm sandbox:live`) on a port of the caller's choice, stopping by itself
// after a while. Started from a checkout of the branch to look at, it gives
// the UI agents' browsers a page to open without clashing with the human's
// sandbox on 7799, and it does not outlive the check it was started for.
// Claude agents are played by the scripted stand-in, so nothing costs money.
import { type ChildProcess, execFileSync, spawn } from "node:child_process";
import { mkdirSync, rmSync } from "node:fs";
import { join } from "node:path";
import { sandboxProject } from "./lib/sandbox-project.ts";

const port = Number(process.argv[2] ?? 7798);
const minutes = Number(process.argv[3] ?? 30);
if (!Number.isInteger(port) || port < 1024 || port > 65535 || port === 7777) {
  throw new Error("usage: sandbox-ui.ts [port 1024-65535, not 7777] [minutes]");
}
if (!(minutes > 0 && minutes <= 120)) {
  throw new Error("minutes must be between 1 and 120");
}

const root = join("data", `sandbox-ui-${port}`);
rmSync(root, { recursive: true, force: true });
mkdirSync(root, { recursive: true });
const tsx = join("node_modules", ".bin", "tsx");
const db = join(root, "agents.db");
// The agents' workspaces are in a project of this run's own, so their
// worktrees and branches never reach the checkout's repository: a second run,
// or one beside it, would find the first one's branches taken.
// The `operator` profile is left out on purpose: the agents that use it show
// the Evals "profile missing" state, beside the ones that score.
const project = sandboxProject(root, ".", ["operator"]);
execFileSync(tsx, [
  "scripts/seed-demo.ts",
  db,
  "--workspace",
  // The researcher's `workspace: data/sandbox`.
  join(project, "data", "sandbox"),
]);

const server: ChildProcess = spawn(
  tsx,
  [
    "src/cli.ts",
    "serve",
    "--port",
    String(port),
    "--db",
    db,
    "--agents",
    join(project, "agentbus", "agents"),
    "--url-file",
    join(root, "url"),
    "--claude-bin",
    "scripts/demo-claude.mjs",
    "--worktrees",
    join(root, "worktrees"),
    // Never the real data/memory that live agents read (ADR 0125).
    "--memory",
    join(root, "memory"),
  ],
  { stdio: "inherit" },
);

const stop = (why: string) => {
  console.log(`sandbox-ui: ${why}, stopping`);
  server.kill("SIGTERM");
};
const timer = setTimeout(
  () => stop(`${minutes} minutes passed`),
  minutes * 60_000,
);
process.on("SIGINT", () => stop("interrupted"));
process.on("SIGTERM", () => stop("terminated"));
server.on("exit", (code) => {
  clearTimeout(timer);
  process.exit(code ?? 0);
});
console.log(
  `sandbox-ui: page URL in ${join(root, "url")}; stops after ${minutes} minutes`,
);

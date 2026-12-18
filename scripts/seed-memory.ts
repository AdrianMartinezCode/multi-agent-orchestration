// Demo agent memory (ADR 0125) for the Memory section of the agent drawer:
// role topics (one loaded always), two projects whose folders share a name so
// the hashed key shows, and no notes for lead (the empty state). The legacy
// MEMORY.md state comes from the real agents' tracked files; nothing is ever
// written under agents/. Only the given root is touched, never data/memory.
import { dirname, join } from "node:path";
import { writeTopic } from "../src/features/memory/app/files.ts";
import { memoryDir, scopeDir } from "../src/features/memory/app/names.ts";

/** The demo's memory root: `memory` next to its database, as the sandbox scripts pass with `--memory`. */
export const demoMemoryRoot = (db: string) => join(dirname(db), "memory");

const at = new Date("2026-12-01T10:00:00Z");

function topic(
  dir: string,
  name: string,
  description: string,
  notes: string[],
  always = false,
) {
  writeTopic(dir, { name, description, always, modified: null, notes }, at);
}

export function seedMemory(root: string): void {
  const builder = memoryDir(root, "builder");
  const role = join(builder, "role");
  topic(
    role,
    "testing",
    "how to run and trust the checks",
    [
      "Run the single test file first, then the full suite before a commit.",
      "A red test is information: report it, never skip it.",
    ],
    true,
  );
  topic(role, "git", "branches and commit messages", [
    "Push only to claude/ branches; never force.",
  ]);
  for (const [repo, notes] of [
    [
      "/home/demo/work/my-app",
      ["Use pnpm, not npm.", "Vite dev server on 5173."],
    ],
    ["/home/demo/forks/my-app", ["This fork pins Node 20."]],
  ] as const) {
    const dir = scopeDir(builder, repo, "project", true);
    if (dir) topic(dir, "setup", "installing and running locally", [...notes]);
  }
  const shop = scopeDir(
    memoryDir(root, "architect"),
    "/home/demo/work/shop-api",
    "project",
    true,
  );
  if (shop) {
    topic(shop, "api", "conventions of the HTTP API", [
      "Errors are JSON with a code and a message.",
    ]);
  }
  // A plugin's agent keeps notes under its qualified id (ADR 0154, 0158).
  topic(
    join(memoryDir(root, "audio.mixer"), "role"),
    "gain",
    "how gain changes are made",
    ["Ramp gain over at least 10 ms; a step clicks."],
  );
  topic(
    join(memoryDir(root, "architect"), "role"),
    "specs",
    "what a spec must hold",
    ["Every spec lists its tests as given, when, then."],
    true,
  );
}

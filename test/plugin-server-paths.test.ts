// Where a plugin agent's files go (ADR 0154, step E1b): its notes under the
// server's `data/memory/<id>/`, its worktree under the server's
// `data/worktrees` on a branch `agent/<id>@<thread>`, and nothing in the
// plugin's own repo but the worktree's checkout.
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, relative, resolve } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { defaultWorktreesDir } from "../src/adapters/claude/instances.ts";
import { loadAllAgents } from "../src/adapters/definitions/agents.ts";
import { fsDefinitions } from "../src/adapters/definitions/definitions.ts";
import {
  ensureWorktree,
  git,
  instanceWorktrees,
} from "../src/adapters/git/worktree.ts";
import type { PluginRoot } from "../src/core/domain/plugin-root.ts";
import { memoryDir } from "../src/features/memory/app/names.ts";
import { gitRepo } from "./git.ts";

const FIXTURE = join(import.meta.dirname, "fixtures", "plugins", "audio");

const tmp = mkdtempSync(join(tmpdir(), "plugin-paths-"));
afterAll(() => rmSync(tmp, { recursive: true, force: true }));

/** A server (its own agents folder) and the audio plugin in a separate git repo. */
const server = join(tmp, "server");
const agentsDir = join(server, "agents");
mkdirSync(join(agentsDir, "base"), { recursive: true });
writeFileSync(
  join(agentsDir, "base", "agent.md"),
  "---\nname: Base\ndescription: A tiny core agent.\nrunner: claude-sdk\nmodel: sonnet\nworkspace: .\ncan_message: []\n---\nYou are base.\n",
);
const repoDir = gitRepo(join(tmp, "audio-repo"));
cpSync(join(FIXTURE, ".agentbus"), join(repoDir, ".agentbus"), {
  recursive: true,
});
const ROOT: PluginRoot = {
  definitionsDir: join(repoDir, ".agentbus"),
  repoDir,
  serverRoot: server,
};

describe("audio.mixer's notes", () => {
  it("land in data/memory/audio.mixer under the server root", () => {
    const memoryRoot = join(server, "data", "memory");
    const agent = loadAllAgents(agentsDir, [ROOT], memoryRoot).find(
      (a) => a.id === "audio.mixer",
    );
    expect(agent?.memoryRoot).toBe(memoryRoot);
    expect(memoryDir(memoryRoot, "audio.mixer")).toBe(
      join(server, "data", "memory", "audio.mixer"),
    );
  });

  it("default to the process's data/memory, not the plugin repo's", () => {
    const agent = loadAllAgents(agentsDir, [ROOT]).find(
      (a) => a.id === "audio.mixer",
    );
    expect(agent?.memoryRoot).toBe(resolve("data", "memory"));
    expect(relative(repoDir, agent?.memoryRoot ?? "").startsWith("..")).toBe(
      true,
    );
  });
});

describe("audio.mixer's task worktree", () => {
  const spec = fsDefinitions(agentsDir, [ROOT]).spec("audio.mixer");
  const worktrees = defaultWorktreesDir(agentsDir);

  it("is under the server's data/worktrees, not in the plugin's repo", () => {
    expect(worktrees).toBe(join(server, "data", "worktrees"));
    expect(spec?.workspace).toBe(resolve(repoDir));
    const path = ensureWorktree(
      "audio.mixer",
      spec?.workspace ?? "",
      worktrees,
      "task:t_1a2b",
    );
    expect(path).toBe(join(worktrees, "audio.mixer@task@t_1a2b"));
    expect(relative(repoDir, path).startsWith("..")).toBe(true);
  });

  it("is on the branch agent/audio.mixer@task@<id> of the plugin's repo", () => {
    ensureWorktree(
      "audio.mixer",
      spec?.workspace ?? "",
      worktrees,
      "task:t_1a2b",
    );
    expect(git(repoDir, ["branch", "--list", "agent/audio.mixer@*"])).toContain(
      "agent/audio.mixer@task@t_1a2b",
    );
  });

  it("reads back as the instance of agent audio.mixer", () => {
    ensureWorktree(
      "audio.mixer",
      spec?.workspace ?? "",
      worktrees,
      "task:t_1a2b",
    );
    expect(instanceWorktrees(worktrees)).toEqual([
      expect.objectContaining({
        agent: "audio.mixer",
        thread: "task:t_1a2b",
        branch: "agent/audio.mixer@task@t_1a2b",
      }),
    ]);
  });
});

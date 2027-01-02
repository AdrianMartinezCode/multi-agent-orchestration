// Workspace-scoped reach (ADR 0164): an agent reaches a plugin's agent only
// from the same plugin, or from a task whose workspace is inside that plugin's
// repo. Two throwaway plugins, `audio` and `text`, both accepting tasks from
// anyone, so only the reach rule answers.

import { mkdirSync, mkdtempSync, realpathSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import type { Action } from "../src/core/gate/domain/model/action.ts";
import type { GateInput } from "../src/core/gate/domain/model/gate-input.ts";
import type { PluginRoot } from "../src/core/plugin/domain/model/plugin-root.ts";
import { AGENTS } from "./definitions.ts";
import { prolog } from "./prolog.ts";
import { fsProject } from "./support/agents.ts";

const CORE = join(import.meta.dirname, "..");

/** A plugin repo with the named agents, each taking tasks from anyone. */
function plugin(id: string, agents: string[]): PluginRoot & { repo: string } {
  const repo = realpathSync(mkdtempSync(join(tmpdir(), `reach-${id}-`)));
  const defs = join(repo, ".agentbus");
  mkdirSync(defs, { recursive: true });
  writeFileSync(
    join(defs, "plugin.md"),
    `---\nid: ${id}\nname: ${id}\nversion: 0.1.0\nworkspaces: [.]\n---\nAgents.\n`,
  );
  for (const agent of agents) {
    mkdirSync(join(defs, "agents", agent), { recursive: true });
    writeFileSync(
      join(defs, "agents", agent, "agent.md"),
      '---\nname: A\ndescription: Does things. Use for things.\nrunner: claude-sdk\nmodel: sonnet\nworkspace: .\naccepts_tasks_from: ["*"]\ncan_message: []\nbash: [ls]\n---\nYou work.\n',
    );
  }
  return {
    definitionsDir: defs,
    repoDir: repo,
    serverRoot: CORE,
    repo,
  };
}

const AUDIO = plugin("audio", ["mixer", "helper"]);
const TEXT = plugin("text", ["x"]);
const defs = fsProject(AGENTS, [AUDIO, TEXT]);
const { gate } = prolog(AGENTS, { plugins: [AUDIO, TEXT] });

const spec = (id: string) => {
  const found = defs.agents.find(id);
  if (!found) throw new Error(`no agent ${id}`);
  return found;
};
const create = (agent: string): Action => ({
  kind: "create_task",
  agent,
  input: "do it",
});
const send = (to: string): Action => ({ kind: "send_message", to, body: "hi" });

const decide = (
  agent: string,
  action: Action,
  task?: GateInput["task"],
  withSpec = true,
) =>
  gate.decide({
    agent,
    action,
    ...(withSpec && { spec: spec(agent) }),
    ...(task && { task }),
  });

describe("who reaches a plugin's agents (ADR 0164)", () => {
  it("lets a core agent create a task from a task in the plugin's repo", async () => {
    await expect(
      decide("lead", create("audio.mixer"), { workspace: AUDIO.repo }),
    ).resolves.toMatchObject({ decision: "allow" });
  });

  it("lets it work from a folder inside the plugin's repo", async () => {
    await expect(
      decide("lead", create("audio.mixer"), {
        workspace: join(AUDIO.repo, "src"),
      }),
    ).resolves.toMatchObject({ decision: "allow" });
  });

  it("denies the same task from a task in another plugin's repo", async () => {
    await expect(
      decide("lead", create("audio.mixer"), { workspace: TEXT.repo }),
    ).resolves.toEqual({ decision: "deny", rule: "workspace_reach/2" });
  });

  it("denies it from a task in core's own repo", async () => {
    await expect(
      decide("lead", create("audio.mixer"), { workspace: CORE }),
    ).resolves.toEqual({ decision: "deny", rule: "workspace_reach/2" });
  });

  it("denies it from a task with no workspace facts, and outside any task", async () => {
    await expect(
      decide("lead", create("audio.mixer"), { depth: 0 }),
    ).resolves.toEqual({ decision: "deny", rule: "workspace_reach/2" });
    await expect(decide("lead", create("audio.mixer"))).resolves.toEqual({
      decision: "deny",
      rule: "workspace_reach/2",
    });
  });

  it("denies a send to a plugin agent in a turn outside any task", async () => {
    await expect(decide("lead", send("audio.mixer"))).resolves.toEqual({
      decision: "deny",
      rule: "workspace_reach/2",
    });
  });

  it("applies the same rule to a send from a task in another repo", async () => {
    await expect(
      decide("lead", send("audio.mixer"), { workspace: TEXT.repo }),
    ).resolves.toEqual({ decision: "deny", rule: "workspace_reach/2" });
  });

  it("lets a plugin agent reach its own plugin from any workspace", async () => {
    for (const task of [
      undefined,
      { workspace: CORE },
      { workspace: TEXT.repo },
    ]) {
      await expect(
        decide("audio.mixer", create("audio.helper"), task),
      ).resolves.toMatchObject({ decision: "allow" });
    }
  });

  it("lets another plugin's agent reach it only by the task's workspace", async () => {
    await expect(
      decide("text.x", create("audio.mixer"), { workspace: AUDIO.repo }),
    ).resolves.toMatchObject({ decision: "allow" });
    await expect(
      decide("text.x", create("audio.mixer"), { workspace: TEXT.repo }),
    ).resolves.toEqual({ decision: "deny", rule: "workspace_reach/2" });
  });

  it("does not limit core's agents among themselves", async () => {
    await expect(
      decide("lead", create("builder"), { workspace: TEXT.repo }),
    ).resolves.toMatchObject({ decision: "allow" });
  });

  it("does not limit an outside caller", async () => {
    await expect(
      decide("external:s1", create("audio.mixer"), undefined, false),
    ).resolves.toMatchObject({ decision: "allow" });
    await expect(
      decide("human", create("audio.mixer"), undefined, false),
    ).resolves.toMatchObject({ decision: "allow" });
  });

  it("lets a team lead route to a plugin agent its task can reach", async () => {
    await expect(
      decide("lead", create("audio.mixer"), { workspace: AUDIO.repo }),
    ).resolves.toMatchObject({ decision: "allow" });
    await expect(
      decide("lead", create("audio.mixer"), { workspace: CORE }),
    ).resolves.toEqual({ decision: "deny", rule: "workspace_reach/2" });
  });

  it("still keeps a team lead to its team for core's agents", async () => {
    await expect(
      decide("lead", create("ml-engineer"), { workspace: AUDIO.repo }),
    ).resolves.toMatchObject({ decision: "deny" });
  });
});

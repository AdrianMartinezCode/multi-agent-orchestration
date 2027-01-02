// The UI quality team (ADR 0101), on the real agents/ and teams/ folders:
// who leads, what each agent may edit and task, and where their browsers
// may go (ADR 0101).
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { FsAgentFolderReader as Agent } from "../src/adapters/out/definitions/fs-agent-folder.reader.ts";
import { loadTeams } from "../src/adapters/out/definitions/teams.ts";
import type { Action } from "../src/core/gate/domain/model/action.ts";
import type { GateInput } from "../src/core/gate/domain/model/gate-input.ts";
import { AGENTS } from "./definitions.ts";
import { prolog } from "./prolog.ts";

const WORK = "/home/u/work/repo";

const { gate } = prolog(AGENTS);
const spec = (id: string) => new Agent({ dir: join(AGENTS, id) }).load();
const decide = (agent: string, action: Action) =>
  gate.decide({ agent, action, spec: spec(agent), workdir: WORK } as GateInput);
const edit = (path: string): Action => ({
  kind: "tool",
  tool: "Write",
  input: { file_path: path, content: "x" },
});
const bash = (command: string): Action => ({
  kind: "tool",
  tool: "Bash",
  input: { command },
});
const go = (url: string): Action => ({
  kind: "tool",
  tool: "mcp__browser__browser_navigate",
  input: { url },
});
const task = (agent: string): Action => ({
  kind: "create_task",
  agent,
  input: "do it",
});

describe("the ui team (ADR 0101)", () => {
  it("is led by ui-lead with the evaluator and the designer", () => {
    const { teams, errors } = loadTeams(AGENTS);
    expect(errors).toEqual([]);
    const ui = teams.find((t) => t.id === "ui");
    expect(ui?.lead).toBe("ui-lead");
    expect(ui?.members).toEqual(["ui-lead", "ux-evaluator", "ui-designer"]);
  });

  it("the lead tasks its members and the builder, nobody else", async () => {
    for (const to of ["ux-evaluator", "ui-designer", "builder"]) {
      await expect(decide("ui-lead", task(to)), to).resolves.toMatchObject({
        decision: "allow",
      });
    }
    await expect(decide("ui-lead", task("reviewer"))).resolves.toEqual({
      decision: "deny",
      rule: "ui-lead:ui_flow_agents_only",
    });
    await expect(decide("ui-lead", edit("runs/t1/x.md"))).resolves.toEqual({
      decision: "deny",
      rule: "ui-lead:no_edits",
    });
  });

  it.each(["ux-evaluator", "ui-designer"])(
    "%s writes only under runs/ and hands no task on",
    async (id) => {
      await expect(decide(id, edit("runs/t1/DESIGN.md"))).resolves.toEqual({
        decision: "allow",
        rule: "edit_in_workspace/2",
      });
      await expect(decide(id, edit("web/src/App.tsx"))).resolves.toEqual({
        decision: "deny",
        rule: `${id}:runs_only`,
      });
      await expect(decide(id, task("builder"))).resolves.toEqual({
        decision: "deny",
        rule: `${id}:no_delegation`,
      });
    },
  );

  it.each(["ux-evaluator", "ui-designer"])(
    "%s browses pages on this machine only",
    async (id) => {
      expect((spec(id).capabilities ?? []).map((c) => c.name)).toEqual([
        "browser",
        "devserver",
      ]);
      for (const url of [
        "http://127.0.0.1:7842/?token=x",
        "http://localhost:5173/",
      ]) {
        await expect(decide(id, go(url)), url).resolves.toEqual({
          decision: "allow",
          rule: "capability_allowed/2",
        });
      }
      for (const url of [
        "https://example.com/",
        "http://localhost.evil.com/",
        "http://127.0.0.1.evil.com/",
        "file:///etc/passwd",
      ]) {
        await expect(decide(id, go(url)), url).resolves.toEqual({
          decision: "deny",
          rule: `${id}:local_pages_only`,
        });
      }
      await expect(
        decide(id, {
          kind: "tool",
          tool: "mcp__browser__browser_take_screenshot",
          input: {},
        }),
      ).resolves.toEqual({ decision: "allow", rule: "capability_allowed/2" });
    },
  );

  it.each(["ux-evaluator", "ui-designer"])(
    "%s starts the live demo page itself (ADR 0106)",
    async (id) => {
      const use = spec(id).capabilities?.find((c) => c.name === "devserver");
      expect(use?.options).toMatchObject({
        commands: {
          ui: {
            run: "pnpm sandbox:ui {port}",
            urlFile: "data/sandbox-ui-{port}/url",
          },
        },
      });
      await expect(
        decide(id, {
          kind: "tool",
          tool: "mcp__devserver__devserver_start",
          input: { name: "ui" },
        }),
      ).resolves.toEqual({ decision: "allow", rule: "capability_allowed/2" });
    },
  );

  it("given ux-evaluator, when it loads, then ui, dev and start are its commands", async () => {
    const commands = (id: string) => {
      const use = spec(id).capabilities?.find((c) => c.name === "devserver");
      const options = use?.options as
        | { commands: Record<string, unknown> }
        | undefined;
      return options?.commands ?? {};
    };
    expect(commands("ux-evaluator")).toEqual({
      ui: {
        run: "pnpm sandbox:ui {port}",
        urlFile: "data/sandbox-ui-{port}/url",
      },
      dev: { run: "npm run dev -- --port {port}" },
      start: { run: "npm start" },
    });
    for (const name of ["dev", "start"]) {
      await expect(
        decide("ux-evaluator", {
          kind: "tool",
          tool: "mcp__devserver__devserver_start",
          input: { name },
        }),
        name,
      ).resolves.toEqual({ decision: "allow", rule: "capability_allowed/2" });
    }
    expect(Object.keys(commands("ui-designer"))).toEqual(["ui"]);
    expect(spec("ux-evaluator").systemPrompt).toContain("`dev`");
    expect(spec("ux-evaluator").systemPrompt).toContain("`start`");
  });

  it("the lead no longer asks the caller to start this repo's page", () => {
    expect(spec("ui-lead").systemPrompt).not.toContain("pnpm sandbox:ui");
    expect(spec("ui-lead").systemPrompt).toContain(
      "start this repo's page themselves",
    );
  });

  it("only the designer opens its mockups, and only under runs/", async () => {
    const mockup = `file://${WORK}/runs/t1/mockup.html`;
    expect(spec("ui-designer").capabilities?.[0]?.options).toMatchObject({
      fileUrls: true,
    });
    await expect(decide("ui-designer", go(mockup))).resolves.toEqual({
      decision: "allow",
      rule: "capability_allowed/2",
    });
    for (const url of [
      `file://${WORK}/web/index.html`,
      `file://${WORK}/runs/../../secret.html`,
      `file://${WORK}/runs/t1/notes.md`,
    ]) {
      await expect(decide("ui-designer", go(url)), url).resolves.toEqual({
        decision: "deny",
        rule: "ui-designer:local_pages_only",
      });
    }
    await expect(decide("ux-evaluator", go(mockup))).resolves.toEqual({
      decision: "deny",
      rule: "ux-evaluator:local_pages_only",
    });
  });

  it.each(["ux-evaluator", "ui-designer"])(
    "%s may not start servers",
    async (id) => {
      for (const cmd of [
        "pnpm sandbox:ui 7812",
        "pnpm sandbox:demo",
        "pnpm cli serve",
      ]) {
        await expect(decide(id, bash(cmd)), cmd).resolves.toEqual({
          decision: "deny",
          rule: "bash_allowed/2",
        });
      }
    },
  );
});

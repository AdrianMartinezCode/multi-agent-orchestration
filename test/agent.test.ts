import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  FsAgent as Agent,
  loadAgents,
} from "../src/adapters/definitions/agents.ts";
import { AgentConfigError } from "../src/core/domain/agent-config/errors.ts";

let root: string;

function writeAgent(id: string, agentMd: string, memory?: string): string {
  const dir = join(root, id);
  mkdirSync(join(dir, "memory"), { recursive: true });
  writeFileSync(join(dir, "agent.md"), agentMd);
  if (memory !== undefined)
    writeFileSync(join(dir, "memory", "MEMORY.md"), memory);
  return dir;
}

const WRITER = `---
name: Writer
model: default
can_message: [planner]
route: provider
subscribes: [pr.opened]
---
You write short texts.
`;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "agent-test-"));
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
});

describe("Agent", () => {
  it("loads a folder into an AgentSpec, ignoring keys it does not use", () => {
    const dir = writeAgent("writer", WRITER, "- likes haiku\n");
    expect(new Agent({ dir }).load()).toEqual({
      id: "writer",
      name: "Writer",
      route: "provider",
      runner: "native",
      model: "default",
      canMessage: ["planner"],
      bash: [],
      web: false,
      systemPrompt: "You write short texts.",
      featureContext: expect.stringContaining("  - likes haiku"),
      dir,
    });
  });

  it("re-reads agent.md on every load, so edits apply on the next turn", () => {
    const dir = writeAgent("writer", WRITER);
    const agent = new Agent({ dir });
    expect(agent.load().systemPrompt).toBe("You write short texts.");

    writeFileSync(
      join(dir, "agent.md"),
      "---\nmodel: default\ncan_message: []\n---\nAnswer in Spanish.\n",
    );
    const spec = agent.load();
    expect(spec.systemPrompt).toBe("Answer in Spanish.");
    expect(spec.canMessage).toEqual([]);
  });

  it("uses the constructor model over the frontmatter, and the folder name as default name", () => {
    const dir = writeAgent("writer", "---\nmodel: default\n---\nHi");
    const spec = new Agent({ dir, model: "local" }).load();
    expect(spec.model).toBe("local");
    expect(spec.name).toBe("writer");
    expect(spec.canMessage).toEqual([]);
  });

  it("keeps notes in data/memory under the process root, or in an injected root", () => {
    const dir = join(root, "writer");
    mkdirSync(dir);
    writeFileSync(join(dir, "agent.md"), WRITER);
    expect(new Agent({ dir }).memoryRoot).toBe(resolve("data", "memory"));
    expect(new Agent({ dir }).memoryRoot).not.toBe(
      join(dirname(root), "data", "memory"),
    );
    const other = join(root, "elsewhere");
    expect(new Agent({ dir, memoryRoot: other }).memoryRoot).toBe(other);
    expect(new Agent({ dir }).load().featureContext).toContain("No notes yet.");
  });

  it("shows the old MEMORY.md as the read-only legacy topic", () => {
    const dir = writeAgent("writer", WRITER, "- old note <!-- msg:m1 -->");
    const memory = new Agent({ dir }).load().featureContext;
    expect(memory).toContain("`legacy` (1 note, read-only)");
    expect(memory).toContain("  - old note\n");
    expect(memory).not.toContain("msg:m1");
  });

  it.each([
    ["missing frontmatter", "no frontmatter", null, /must start with a ---/],
    ["unclosed frontmatter", "---\nmodel: x\n", null, /not closed/],
    ["invalid YAML", "---\nmodel: [x\n---\n", null, /invalid YAML/],
    ["missing model", "---\nname: W\n---\n", "model", /"model" is required/],
    ["model not a string", "---\nmodel: 3\n---\n", "model", /non-empty string/],
    [
      "unknown route",
      "---\nmodel: x\nroute: shell\n---\n",
      "route",
      /"route" must be one of: provider, claude-code/,
    ],
    [
      "claude-code without workspace",
      "---\nroute: claude-code\n---\n",
      "workspace",
      /"workspace" or workspaces is required for runner claude-cli/,
    ],
    [
      "bash not a list of strings",
      "---\nroute: claude-code\nworkspace: repo\nbash: [ls, 3]\n---\n",
      "bash",
      /"bash" must be a list of command prefixes/,
    ],
    [
      "web not a boolean",
      "---\nroute: claude-code\nworkspace: repo\nweb: yes please\n---\n",
      "web",
      /"web" must be true or false/,
    ],
    [
      "subagents not a boolean",
      "---\nroute: claude-code\nworkspace: repo\nsubagents: sometimes\n---\n",
      "subagents",
      /"subagents" must be true or false/,
    ],
    [
      "an unknown effort",
      "---\nroute: claude-code\nworkspace: repo\neffort: extreme\n---\n",
      "effort",
      /"effort" must be one of: low, medium, high, xhigh, max/,
    ],
    ...["[]", '[""]', '"opus,sonnet"', "3"].map(
      (value) =>
        [
          `fallback_model ${value}`,
          `---\nroute: claude-code\nworkspace: repo\nfallback_model: ${value}\n---\n`,
          "fallback_model",
          /"fallback_model" must be a model name or a list of model names/,
        ] as [string, string, string, RegExp],
    ),
    [
      "an unknown runner",
      "---\nmodel: x\nrunner: shell\n---\n",
      "runner",
      /"runner" must be one of: native, claude-cli, claude-sdk/,
    ],
    [
      "runner: sdk without route: claude-code",
      "---\nmodel: x\nrunner: sdk\n---\n",
      "runner",
      /"runner" must be one of: native, claude-cli, claude-sdk/,
    ],
    [
      "a route that does not match the runner",
      "---\nrunner: claude-sdk\nroute: provider\nworkspace: repo\n---\n",
      "route",
      /"route" is claude-code for runner claude-sdk/,
    ],
    [
      "a Claude field on a native agent",
      "---\nmodel: x\nbash: [ls]\n---\n",
      "bash",
      /"bash" is read by runner claude-cli, claude-sdk, antigravity-cli, not native/,
    ],
    [
      "a native field on a Claude agent",
      "---\nrunner: claude-cli\nworkspace: repo\ntags: [fast]\n---\n",
      "tags",
      /"tags" is read by runner native, not claude-cli/,
    ],
    [
      "a chain on a Claude agent",
      "---\nrunner: claude-sdk\nworkspace: repo\nmodel: [opus, sonnet]\n---\n",
      "model",
      /must be one Claude model for runner claude-sdk/,
    ],
    [
      "can_message not a list",
      "---\nmodel: x\ncan_message: planner\n---\n",
      "can_message",
      /"can_message" must be a list/,
    ],
  ])("rejects %s with the file and field", (_, text, field, message) => {
    const dir = writeAgent("writer", text);
    const error = (() => {
      try {
        new Agent({ dir }).load();
      } catch (err) {
        return err;
      }
    })();
    expect(error).toBeInstanceOf(AgentConfigError);
    expect((error as AgentConfigError).field).toBe(field);
    expect((error as Error).message).toContain(join(dir, "agent.md"));
    expect((error as Error).message).toMatch(message);
  });

  it("loads a claude-code agent without a model, resolving its workspace from the project root", () => {
    const dir = writeAgent(
      "coder",
      "---\nroute: claude-code\nworkspace: data/sandbox\nbash: [ls, git status]\nweb: true\n---\nCode.",
    );
    const spec = new Agent({ dir }).load();
    expect(spec.route).toBe("claude-code");
    expect(spec.model).toBeUndefined();
    expect(spec.bash).toEqual(["ls", "git status"]);
    expect(spec.web).toBe(true);
    expect(spec).not.toHaveProperty("subagents");
    // The agent folder is <project>/<agents>/coder, so the project root is two levels up.
    expect(spec.workspace).toBe(join(root, "..", "data", "sandbox"));
  });

  it.each([
    ["", "native", "provider"],
    ["runner: native\n", "native", "provider"],
    ["route: provider\n", "native", "provider"],
    ["runner: claude-cli\nworkspace: repo\n", "claude-cli", "claude-code"],
    ["route: claude-code\nworkspace: repo\n", "claude-cli", "claude-code"],
    [
      "route: claude-code\nrunner: cli\nworkspace: repo\n",
      "claude-cli",
      "claude-code",
    ],
    ["runner: claude-sdk\nworkspace: repo\n", "claude-sdk", "claude-code"],
    [
      "route: claude-code\nrunner: sdk\nworkspace: repo\n",
      "claude-sdk",
      "claude-code",
    ],
    [
      "runner: claude-sdk\nroute: claude-code\nworkspace: repo\n",
      "claude-sdk",
      "claude-code",
    ],
  ])("reads %j as runner %s on route %s (ADR 0081)", (keys, runner, route) => {
    const dir = writeAgent("a", `---\nmodel: m\n${keys}---\nHi.`);
    const spec = new Agent({ dir }).load();
    expect(spec.runner).toBe(runner);
    expect(spec.route).toBe(route);
  });

  it("ignores keys no runner kind reads, and null for another kind's key", () => {
    const dir = writeAgent(
      "a",
      "---\nmodel: m\ntools: [x]\nsubscribes: [pr.opened]\nbash:\n---\nHi.",
    );
    expect(new Agent({ dir }).load().bash).toEqual([]);
  });

  it.each(["low", "medium", "high", "xhigh", "max"])(
    "loads effort %s; unset leaves it out",
    (effort) => {
      const dir = writeAgent(
        "coder",
        `---\nroute: claude-code\nworkspace: repo\neffort: ${effort}\n---\nCode.`,
      );
      expect(new Agent({ dir }).load().effort).toBe(effort);
      const plain = writeAgent(
        "plain",
        "---\nroute: claude-code\nworkspace: repo\n---\nCode.",
      );
      expect(new Agent({ dir: plain }).load()).not.toHaveProperty("effort");
    },
  );

  it.each([
    ["claude-opus-5-5", ["claude-opus-5-5"]],
    ["[claude-opus-5-5, sonnet]", ["claude-opus-5-5", "sonnet"]],
  ])("loads fallback_model %s; unset leaves it out", (value, expected) => {
    const load = (id: string, line: string) =>
      new Agent({
        dir: writeAgent(
          id,
          `---\nroute: claude-code\nworkspace: repo\n${line}---\nCode.`,
        ),
      }).load();
    expect(load("coder", `fallback_model: ${value}\n`).fallbackModels).toEqual(
      expected,
    );
    expect(load("plain", "")).not.toHaveProperty("fallbackModels");
  });

  it("rejects a folder without agent.md", () => {
    expect(() => new Agent({ dir: join(root, "ghost") }).load()).toThrow(
      /agent\.md: not found/,
    );
  });
});

describe("loadAgents", () => {
  it("returns one agent per folder with an agent.md, sorted", () => {
    writeAgent("writer", WRITER);
    writeAgent("planner", WRITER);
    mkdirSync(join(root, "notes"));
    writeFileSync(join(root, "README.md"), "not an agent");

    expect(loadAgents(root).map((a) => a.id)).toEqual(["planner", "writer"]);
  });
});

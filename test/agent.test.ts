import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { Agent, loadAgents } from "../src/agent.ts";
import { systemMessage } from "../src/context.ts";
import { AgentConfigError } from "../src/frontmatter.ts";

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
      model: "default",
      canMessage: ["planner"],
      bash: [],
      web: false,
      systemPrompt: "You write short texts.",
      memory: "- likes haiku\n",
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

  it("loads knowledge/*.md in name order, skipping subfolders, into the system message", () => {
    const dir = writeAgent("writer", WRITER);
    mkdirSync(join(dir, "knowledge", "papers"), { recursive: true });
    writeFileSync(join(dir, "knowledge", "b-style.md"), "# Style\nShort.\n");
    writeFileSync(join(dir, "knowledge", "a-method.md"), "# Method\nPlan.\n");
    writeFileSync(join(dir, "knowledge", "notes.txt"), "not markdown");
    writeFileSync(join(dir, "knowledge", "papers", "p.md"), "# Paper\n");
    const spec = new Agent({ dir }).load();
    expect(spec.knowledge).toBe("# Method\nPlan.\n\n# Style\nShort.");
    expect(systemMessage(spec)).toContain(
      "## Knowledge\n# Method\nPlan.\n\n# Style\nShort.",
    );

    rmSync(join(dir, "knowledge"), { recursive: true });
    const bare = new Agent({ dir }).load();
    expect(bare.knowledge).toBeUndefined();
    expect(systemMessage(bare)).not.toContain("## Knowledge");
  });

  it("uses the constructor model over the frontmatter, and the folder name as default name", () => {
    const dir = writeAgent("writer", "---\nmodel: default\n---\nHi");
    const spec = new Agent({ dir, model: "local" }).load();
    expect(spec.model).toBe("local");
    expect(spec.name).toBe("writer");
    expect(spec.canMessage).toEqual([]);
  });

  it("treats a missing MEMORY.md as empty and creates it on appendMemory", () => {
    const dir = join(root, "writer");
    mkdirSync(dir);
    writeFileSync(join(dir, "agent.md"), WRITER);
    const agent = new Agent({ dir });
    expect(agent.load().memory).toBe("");

    agent.appendMemory("prefers\nshort answers");
    expect(agent.load().memory).toBe("- prefers short answers\n");
  });

  it("writes a tagged note once even when the turn is replayed", () => {
    const dir = writeAgent("writer", WRITER, "- old note");
    const agent = new Agent({ dir });
    agent.appendMemory("user likes haiku", "m1");
    agent.appendMemory("user likes haiku", "m1");
    agent.appendMemory("second", "m2");

    expect(readFileSync(join(dir, "memory", "MEMORY.md"), "utf8")).toBe(
      "- old note\n- user likes haiku <!-- msg:m1 -->\n- second <!-- msg:m2 -->\n",
    );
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
      /"workspace" or workspaces is required for route claude-code/,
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

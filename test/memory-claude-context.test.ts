// The opt-in to the human's Claude Code notes (ADR 0151): the `claude_memory`
// field and its fact, the gate rule, and the turn's context block.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { loadAgents } from "../src/adapters/definitions/agents.ts";
import { agentFacts } from "../src/adapters/swipl/facts.ts";
import type { AgentSpec } from "../src/core/domain/types.ts";
import { fsClaudeNotes } from "../src/features/memory/adapters/claude-fs.ts";
import { bindClaudeNotes } from "../src/features/memory/app/claude.ts";
import { claudeMemoryFacts } from "../src/features/memory/app/claude-field.ts";
import { memoryContext } from "../src/features/memory/app/context.ts";
import type { Store } from "../src/ports/store/store.ts";
import { prolog } from "./prolog.ts";

let root: string;
let cfg: string;
let agents: string;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "memory-claude-ctx-"));
  cfg = join(root, "claude");
  agents = join(root, "agents");
  mkdirSync(cfg);
  for (const [id, extra] of [
    ["reader", "claude_memory: read\n"],
    ["plain", ""],
  ] as const) {
    mkdirSync(join(agents, id), { recursive: true });
    writeFileSync(
      join(agents, id, "agent.md"),
      `---\nmodel: default\ncan_message: []\n${extra}---\nYou are ${id}.\n`,
    );
  }
  bindClaudeNotes(fsClaudeNotes(cfg));
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

const REPO = "/h/repo";
function claude(files: Record<string, string>) {
  const dir = join(
    cfg,
    "projects",
    resolve(REPO).replace(/[^A-Za-z0-9]/g, "-"),
    "memory",
  );
  mkdirSync(dir, { recursive: true });
  for (const [name, text] of Object.entries(files)) {
    writeFileSync(join(dir, name), text);
  }
}
const note = (description: string, type?: string, body = "BODY") =>
  `---\nname: n\ndescription: ${description}\n${type ? `metadata:\n  type: ${type}\n` : ""}---\n${body}\n`;

const load = (id: string) =>
  loadAgents(agents)
    .find((a) => a.id === id)
    ?.load() as AgentSpec;

describe("the claude_memory field", () => {
  it("loads from agent.md as claudeMemory, and only an unset agent lacks it", () => {
    expect((load("reader") as { claudeMemory?: string }).claudeMemory).toBe(
      "read",
    );
    expect((load("plain") as { claudeMemory?: string }).claudeMemory).toBe(
      undefined,
    );
  });

  it("gives the fact claude_memory(Agent, read) only for read", () => {
    const spec = (claudeMemory?: string) =>
      ({ id: "a", ...(claudeMemory && { claudeMemory }) }) as AgentSpec;
    expect(claudeMemoryFacts(spec("read"))).toEqual([
      { name: "claude_memory", args: ["a", "read"] },
    ]);
    expect(claudeMemoryFacts(spec())).toEqual([]);
    expect(claudeMemoryFacts(spec("write"))).toEqual([]);
  });

  it("reaches the gate's facts for a loaded agent", () => {
    const facts = agentFacts([load("reader"), load("plain")]).map(
      (f) => `${f.name}(${f.args.join(", ")})`,
    );
    expect(facts).toContain("claude_memory(reader, read)");
    expect(facts).not.toContain("claude_memory(plain, read)");
  });
});

describe("the gate for recall(claude)", () => {
  let gate: ReturnType<typeof prolog>["gate"];
  beforeEach(() => {
    gate = prolog(agents).gate;
  });
  const ask = (agent: string, scope: string) =>
    gate({
      agent,
      action: { kind: "recall", scope, topic: "a" } as never,
      spec: load(agent),
    });

  it("allows an agent with claude_memory: read and denies the rest", async () => {
    expect(await ask("reader", "claude")).toEqual({
      decision: "allow",
      rule: "claude_memory/2",
    });
    expect(await ask("plain", "claude")).toEqual({
      decision: "deny",
      rule: "claude_memory/2",
    });
  });

  it("keeps recall(role) and recall(project) allowed either way", async () => {
    for (const scope of ["role", "project"]) {
      for (const agent of ["reader", "plain"]) {
        expect((await ask(agent, scope)).decision, `${agent} ${scope}`).toBe(
          "allow",
        );
      }
    }
  });
});

describe("the Claude notes block of a turn", () => {
  const HEAD =
    "### Claude notes (read-only, the human's Claude Code memory for this project)";
  const spec = (over: Record<string, unknown> = {}) =>
    ({
      id: "coder",
      name: "coder",
      route: "provider",
      runner: "native",
      canMessage: [],
      bash: [],
      web: false,
      systemPrompt: "",
      featureContext: "",
      dir: join(agents, "coder"),
      workspace: REPO,
      claudeMemory: "read",
      ...over,
    }) as AgentSpec;
  const turn = () => ({
    memoryRoot: join(root, "mem"),
    store: { tasks: { get: () => null } } as unknown as Store,
    thread: "t-main",
    pluginAgentsOf: () => null,
  });

  it("lists each note with its type and description, never its body", () => {
    claude({
      "MEMORY.md": "- [D](d.md) — hook text\n",
      "a.md": note("How tests run", "feedback", "SECRET-A"),
      "c.md": note("No type here", undefined, "SECRET-C"),
      "d.md": "---\nname: d\n---\nSECRET-D\n",
    });
    const text = memoryContext(spec(), turn());
    expect(text).toContain(HEAD);
    expect(text).toContain("`a.md` (feedback): How tests run");
    expect(text).toContain("`c.md`: No type here");
    expect(text).toContain("`d.md`: hook text");
    expect(text).not.toContain("SECRET");
    expect(text).toContain('recall(scope: "claude"');
  });

  it("shows 20 notes and counts the rest", () => {
    const files: Record<string, string> = {};
    for (let i = 1; i <= 25; i++) {
      files[`n${String(i).padStart(2, "0")}.md`] = note(`note ${i}`);
    }
    claude(files);
    const section = memoryContext(spec(), turn()).split(HEAD)[1] ?? "";
    expect(section.match(/`n\d\d\.md`/g)).toHaveLength(20);
    expect(section).toContain("`n20.md`");
    expect(section).not.toContain("`n21.md`");
    expect(section).toContain("…and 5 more");
  });

  it("is left out when the agent is not opted in, has no project, or the project has no notes", () => {
    claude({ "a.md": note("How tests run", "user") });
    const off = memoryContext(spec({ claudeMemory: undefined }), turn());
    expect(off).not.toContain("Claude notes");
    expect(off).not.toContain('recall(scope: "claude"');
    expect(memoryContext(spec({ workspace: undefined }), turn())).not.toContain(
      "Claude notes",
    );
    expect(memoryContext(spec({ workspace: "/h/none" }), turn())).not.toContain(
      "Claude notes",
    );
  });
});

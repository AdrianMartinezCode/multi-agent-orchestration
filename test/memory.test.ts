import { createHash } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { claudeSystemPrompt } from "../src/adapters/out/claude/args.ts";
import type { AgentSpec } from "../src/core/agent/domain/model/agent-spec.ts";
import { agentToolSpecs } from "../src/core/engine/tool-call/bus-tools.ts";
import { featureContext } from "../src/features/context.ts";
import type { RememberAction } from "../src/features/memory/adapters/in/turn/memory.tools.ts";
import {
  matchingNotes,
  removeNote,
} from "../src/features/memory/domain/model/topic.ts";
import {
  checkTopic,
  sanitizeKey,
} from "../src/features/memory/domain/model/topic-name.ts";
import type { Repositories } from "../src/main/repositories.ts";
import { AGENTS } from "./definitions.ts";
import {
  type MemoryToolContext,
  memoryDir,
  projectKey,
  projectOf,
  renderMemory,
  runMemoryTool,
  writeTopic,
} from "./support/memory.ts";

let root: string;
let agentDir: string;
let mem: string;

/** A store that knows one task, `task:t1`. */
const store = (task?: { agent: string; workspace?: string }) =>
  ({
    tasks: {
      ofThread: (thread: string) =>
        thread === "task:t1" && task ? task : null,
    },
  }) as unknown as Repositories;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "memory-test-"));
  agentDir = join(root, "agents", "coder");
  mkdirSync(agentDir, { recursive: true });
  mem = memoryDir(join(root, "data", "memory"), "coder");
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

const ctx = (
  over: Partial<MemoryToolContext> & { workspace?: string } = {},
): MemoryToolContext => ({
  spec: {
    id: "coder",
    ...(over.workspace !== undefined && { workspace: over.workspace }),
  },
  store: store(),
  thread: "t-main",
  tag: "m1",
  memoryRoot: join(root, "data", "memory"),
  ...over,
});

const remember = (note: string, over: Partial<RememberAction> = {}) =>
  ({
    kind: "remember",
    note,
    scope: "role",
    topic: "testing",
    description: "How tests run",
    ...over,
  }) as RememberAction;

describe("matchingNotes and removeNote", () => {
  const short = "Run pnpm test";
  const long = "Run pnpm test with --run in CI";
  const topicOf = (...stored: string[]) => ({
    name: "testing",
    description: "How tests run",
    always: false,
    modified: null,
    notes: stored,
  });

  it("matches only the note whose whole text is quoted", () => {
    expect(matchingNotes(topicOf(short, long), short)).toEqual([short]);
  });

  it("removes only the note whose whole text is quoted", () => {
    const topic = topicOf(short, long);
    const left = removeNote(topic, short);
    expect(left.hits).toEqual([short]);
    expect(left.topic.notes).toEqual([long]);
  });

  it("removes exactly one of two identical notes", () => {
    const topic = topicOf(short, short);
    const left = removeNote(topic, short);
    expect(left.hits).toEqual([short]);
    expect(left.topic.notes).toEqual([short]);
  });

  it("refuses a partial quote that several notes contain", () => {
    const topic = topicOf(short, long);
    const left = removeNote(topic, "pnpm");
    expect(left.hits).toEqual([short, long]);
    expect(left.topic.notes).toEqual([short, long]);
  });
});

describe("projectOf", () => {
  const spec = { id: "coder", workspace: "/r/default" };
  it("uses the agent's own task workspace, else its default, else null", () => {
    expect(
      projectOf(store({ agent: "coder", workspace: "/r/a" }), spec, "task:t1"),
    ).toBe("/r/a");
    expect(
      projectOf(store({ agent: "other", workspace: "/r/a" }), spec, "task:t1"),
    ).toBe("/r/default");
    expect(projectOf(store(), { id: "coder" }, "task:t1")).toBeNull();
  });
});

describe("names", () => {
  it("hashes only the second path with the same basename; a read creates nothing", () => {
    expect(projectKey(mem, "/x/app")).toBe("app");
    expect(existsSync(join(mem, "projects"))).toBe(false);
    projectKey(mem, "/x/app", { create: true });
    expect(readFileSync(join(mem, "projects", "app", ".path"), "utf8")).toBe(
      "/x/app\n",
    );
    const hex = createHash("sha256").update("/y/app").digest("hex").slice(0, 6);
    expect(projectKey(mem, "/y/app")).toBe(`app-${hex}`);
    expect(projectKey(mem, "/x/app")).toBe("app");
  });

  it("rejects bad topic names and sanitises repo names", () => {
    for (const t of ["../etc", "Foo", "legacy", "a".repeat(49)]) {
      expect(checkTopic(t)).not.toBeNull();
    }
    expect(checkTopic("a".repeat(48))).toBeNull();
    expect(sanitizeKey("/x/..")).not.toMatch(/^\.|\//);
    expect(sanitizeKey("/x/.hidden repo")).toBe("hidden-repo");
  });
});

describe("remember, recall, forget", () => {
  it("writes nothing for a bad topic", () => {
    for (const topic of ["../etc", "Foo", "legacy", "a".repeat(49)]) {
      expect(runMemoryTool(remember("n", { topic }), ctx())).toMatch(/^error:/);
    }
    expect(existsSync(mem)).toBe(false);
  });

  it("needs a description for a new topic, then writes frontmatter, note and tag", () => {
    expect(
      runMemoryTool(
        { kind: "remember", note: "n", scope: "role", topic: "testing" },
        ctx(),
      ),
    ).toMatch(/give it a description/);
    expect(runMemoryTool(remember("use pnpm"), ctx())).toBe(
      "saved to role memory, topic testing (1 notes)",
    );
    const text = readFileSync(join(mem, "role", "testing.md"), "utf8");
    expect(text).toMatch(/^---\ndescription: How tests run\nmodified: /);
    expect(text).toContain("- use pnpm <!-- msg:m1 -->\n");
  });

  it("keeps two different notes of one turn and drops a replayed one", () => {
    runMemoryTool(remember("one"), ctx());
    runMemoryTool(remember("two"), ctx());
    expect(runMemoryTool(remember("one"), ctx())).toBe("already saved");
    const text = readFileSync(join(mem, "role", "testing.md"), "utf8");
    expect(text.match(/^- /gm)).toHaveLength(2);
  });

  it("refuses a long note and a full topic", () => {
    expect(runMemoryTool(remember("x".repeat(301)), ctx())).toMatch(/300/);
    for (let i = 0; i < 30; i++) runMemoryTool(remember(`n${i}`), ctx());
    expect(runMemoryTool(remember("more"), ctx())).toBe(
      "error: topic 'testing' has 30 notes; forget or merge some first",
    );
  });

  it("has no project scope without a project, and writes .path with one", () => {
    const off = runMemoryTool(remember("n", { scope: "project" }), ctx());
    expect(off).toMatch(/this turn has no project/);
    expect(
      runMemoryTool({ kind: "recall", scope: "project", topic: "t" }, ctx()),
    ).toMatch(/this turn has no project/);
    runMemoryTool(
      remember("n", { scope: "project" }),
      ctx({ workspace: "/r/a" }),
    );
    expect(readFileSync(join(mem, "projects", "a", ".path"), "utf8")).toBe(
      "/r/a\n",
    );
  });

  it("forgets one matching note, lists ambiguous ones, deletes an empty topic", () => {
    runMemoryTool(remember("use pnpm"), ctx());
    runMemoryTool(remember("use pnpm test"), ctx());
    const forget = (note: string) =>
      runMemoryTool(
        { kind: "forget", scope: "role", topic: "testing", note },
        ctx(),
      );
    expect(forget("pnpm")).toMatch(/^error: 2 notes match; quote more/);
    expect(forget("pnpm test")).toMatch(/^removed/);
    expect(forget("pnpm test")).toBe(
      "error: no note in 'testing' contains 'pnpm test'",
    );
    forget("use pnpm");
    expect(readdirSync(join(mem, "role"))).toEqual([]);
  });

  it("recalls a topic without tags, or lists the topics", () => {
    runMemoryTool(remember("use pnpm"), ctx());
    expect(
      runMemoryTool({ kind: "recall", scope: "role", topic: "testing" }, ctx()),
    ).toBe("role topic testing: How tests run\n- use pnpm");
    expect(
      runMemoryTool({ kind: "recall", scope: "role", topic: "nope" }, ctx()),
    ).toBe("error: no role topic 'nope'; topics: testing");
  });

  it("treats legacy as read-only", () => {
    mkdirSync(join(agentDir, "memory"));
    writeFileSync(
      join(agentDir, "memory", "MEMORY.md"),
      "- old <!-- msg:a -->\n",
    );
    expect(runMemoryTool(remember("n", { topic: "legacy" }), ctx())).toMatch(
      /read-only/,
    );
    const forgot = runMemoryTool(
      { kind: "forget", scope: "role", topic: "legacy", note: "old" },
      ctx(),
    );
    expect(forgot).toMatch(/read-only/);
    const block = renderMemory(mem, agentDir, null);
    expect(block).toContain("`legacy` (1 note, read-only)");
    expect(block).toContain("  - old\n");
  });
});

/** The spec keys that decide an agent's tools, read from its real `agent.md`. */
const loadSpecFor = (id: string) => {
  const md = readFileSync(
    join(AGENTS, id, "agent.md"),
    "utf8",
  );
  const judges = /^judges_evals: true$/m.test(md);
  const labels = /^labels_evals: true$/m.test(md);
  return {
    id,
    ...(judges && { judgesEvals: true }),
    ...(labels && { labelsEvals: true }),
  } as unknown as AgentSpec;
};
const NO_TURN = { memoryRoot: "/nonexistent", thread: null } as never;

const NEW_GUIDANCE =
  "Role notes (true in any project) and notes for this project only. Before you start, recall(scope, topic) each listed topic whose description matches the task. Before you end a task, remember at most one or two notes, and only when something taught you one: a denied command and what worked instead, a repo command, path or convention found the hard way, a correction from your caller, a reviewer or the human, an approach that failed. Scope project when it holds only for this repo, role otherwise. One short sentence per note; check the topics before adding one; when a note is wrong, forget it and remember the corrected one.";

describe("every agent's finish step (ADR 0150)", () => {
  const files = readdirSync(AGENTS)
    .map((id) => join(AGENTS, id, "agent.md"))
    .filter((file) => existsSync(file));

  it("finds the agents", () => {
    expect(files.length).toBeGreaterThan(0);
  });

  it.each(files.map((file) => [file.split("/").at(-2), file] as const))(
    "%s tells the agent to save a note before it ends, not only for a lasting lesson",
    (id, file) => {
      const text = readFileSync(file, "utf8");
      expect(text).not.toContain("only for a lasting lesson");
      if (id && id in NO_MEMORY) {
        expect(text).not.toContain("mcp__agentbus__remember");
      } else {
        expect(text).toContain("mcp__agentbus__remember");
      }
    },
  );
});

/**
 * Agents that keep no memory, with why. None is offered a memory tool. The judge
 * is toolless (test/features/evals/toolless.test.ts); the labeller is not.
 */
const NO_MEMORY: Record<string, string> = {
  // Notes would change its verdicts between calibrations, and a calibration is
  // per rubric version and judge model (ADR 0162 §5).
  "eval-judge": "a judge must give the same verdict for the same item",
  "eval-labeller": "notes would change its verdicts over time",
};

describe("agents without memory", () => {
  const toolNames = (spec: AgentSpec) =>
    agentToolSpecs(spec).map((t) => t.name);

  it.each(Object.keys(NO_MEMORY))("%s is offered no memory tool", (id) => {
    const spec = loadSpecFor(id);
    for (const tool of ["remember", "recall", "forget", "amend_memory"]) {
      expect(toolNames(spec)).not.toContain(tool);
    }
    expect(featureContext(spec, NO_TURN)).not.toContain("## Memory");
  });

  it("eval-labeller has no memory but keeps its label tools", () => {
    const names = toolNames(loadSpecFor("eval-labeller"));
    expect(names).toContain("get_label_item");
    expect(names).toContain("submit_label");
    expect(names).not.toContain("remember");
  });

  it("a labeller that handles feedback is not offered amend_memory", () => {
    const curator = { id: "x", handlesFeedback: true };
    expect(toolNames(curator as unknown as AgentSpec)).toContain(
      "amend_memory",
    );
    const labeller = { ...curator, labelsEvals: true };
    expect(toolNames(labeller as unknown as AgentSpec)).not.toContain(
      "amend_memory",
    );
  });

  it("a labeller's Claude prompt names no memory tool", () => {
    const spec: AgentSpec = {
      id: "x",
      name: "X",
      route: "claude-code",
      runner: "claude-cli",
      workspace: "/repo",
      canMessage: [],
      bash: [],
      web: false,
      systemPrompt: "You label.",
      featureContext: "",
      dir: "/agents/x",
    };
    const memory = [
      "mcp__agentbus__remember",
      "mcp__agentbus__recall",
      "mcp__agentbus__forget",
      "Your only memory",
    ];
    const kept = ["mcp__agentbus__send_message", "mcp__agentbus__ask_human"];
    const control = claudeSystemPrompt(spec, "/wt");
    for (const text of [...memory, ...kept]) expect(control).toContain(text);
    const labeller = claudeSystemPrompt(
      { ...spec, labelsEvals: true } as AgentSpec,
      "/wt",
    );
    for (const text of kept) expect(labeller).toContain(text);
    for (const text of memory) expect(labeller).not.toContain(text);
  });
});

describe("renderMemory", () => {
  const topic = (
    dir: string,
    name: string,
    notes: string[],
    always = false,
    at = "2026-12-09T00:00:00.000Z",
  ) =>
    writeTopic(
      dir,
      { name, description: `about ${name}`, always, modified: null, notes },
      new Date(at),
    );

  it("inlines always topics, lists the rest, and shows only this project", () => {
    topic(join(mem, "role"), "style", ["short <!-- msg:x -->"], true);
    topic(join(mem, "role"), "testing", ["a", "b"]);
    projectKey(mem, "/r/a", { create: true });
    projectKey(mem, "/r/b", { create: true });
    topic(join(mem, "projects", "a"), "pipeline", ["p"]);
    topic(join(mem, "projects", "b"), "secret-b", ["q"]);
    const block = renderMemory(mem, agentDir, "/r/a");
    expect(block).toContain(
      "- `style` (1 note, 2026-12-09): about style\n  - short",
    );
    expect(block).not.toContain("msg:x");
    expect(block).toContain("- `testing` (2 notes, 2026-12-09): about testing");
    expect(block).not.toContain("  - a");
    expect(block).toContain("### Project `a` (/r/a)\n- `pipeline` (1 note");
    expect(block).not.toContain("secret-b");
    const off = renderMemory(mem, agentDir, null);
    expect(off).toContain("Project notes are off");
    expect(off).not.toContain("pipeline");
  });

  it("opens with the guidance: recall before starting, remember at the end and when (ADR 0150)", () => {
    expect(renderMemory(mem, agentDir, "/r/a").startsWith(NEW_GUIDANCE)).toBe(
      true,
    );
  });

  it("caps the index at 40 topics and inlined notes at 60", () => {
    for (let i = 0; i < 45; i++) topic(join(mem, "role"), `t${i}`, ["n"]);
    const block = renderMemory(mem, agentDir, null);
    expect(block.match(/^- `/gm)).toHaveLength(40);
    expect(block).toContain("…and 5 more topics");
    rmSync(join(mem, "role"), { recursive: true });
    const many = (k: number) =>
      Array.from({ length: 35 }, (_, j) => `n${k}-${j}`);
    topic(join(mem, "role"), "big-a", many(1), true, "2026-12-09T00:00:00Z");
    topic(join(mem, "role"), "big-b", many(2), true, "2026-12-08T00:00:00Z");
    const capped = renderMemory(mem, agentDir, null);
    expect(capped.match(/^ {2}- /gm)?.length).toBeLessThanOrEqual(60);
    expect(capped).toContain("(always, not inlined: over the limit)");
  });
});

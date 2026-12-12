import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { claudeSystemPrompt } from "../src/adapters/claude/args.ts";
import { sdkOptions } from "../src/adapters/claude/sdk-runner.ts";
import { FsAgent as Agent } from "../src/adapters/definitions/agents.ts";
import type { OpenTurn } from "../src/core/app/turns.ts";

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "skills-test-"));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const skill = (name: string, description = "How to research.") =>
  `---\nname: ${name}\ndescription: ${description}\n---\nThe steps.\n`;

function writeAgent(
  frontmatter: string,
  skills: Record<string, string> = {},
  subagents: Record<string, string> = {},
) {
  writeFileSync(
    join(dir, "agent.md"),
    `---\nroute: claude-code\nworkspace: repo\n${frontmatter}\n---\nLead.\n`,
  );
  for (const [name, text] of Object.entries(skills)) {
    mkdirSync(join(dir, "skills", name), { recursive: true });
    writeFileSync(join(dir, "skills", name, "SKILL.md"), text);
  }
  mkdirSync(join(dir, "subagents"), { recursive: true });
  for (const [name, text] of Object.entries(subagents)) {
    writeFileSync(join(dir, "subagents", `${name}.md`), text);
  }
  return new Agent({ dir });
}

const options = (agent: Agent) =>
  sdkOptions({
    spec: agent.load(),
    system: "s",
    session: null,
    port: 1,
    turn: { workdir: "/w", token: "t" } as OpenTurn,
    hook: async () => ({}),
    abortController: new AbortController(),
    env: {},
  });

describe("agent skills (ADR 0078)", () => {
  it("loads the listed skills' names and descriptions", () => {
    const spec = writeAgent("runner: sdk\nskills: [research-method]", {
      "research-method": skill("research-method"),
    }).load();
    expect(spec.skills).toEqual([
      { name: "research-method", description: "How to research." },
    ]);
  });

  it("needs runner: claude-sdk, an existing SKILL.md, a matching name and a description", () => {
    expect(() =>
      writeAgent("skills: [research-method]", {
        "research-method": skill("research-method"),
      }).load(),
    ).toThrow(/"skills" is read by runner claude-sdk, not claude-cli/);
    expect(() => writeAgent("runner: sdk\nskills: [ghost]").load()).toThrow(
      /no file skills\/ghost\/SKILL.md/,
    );
    expect(() =>
      writeAgent("runner: sdk\nskills: [a]", { a: skill("b") }).load(),
    ).toThrow(/must be 'a'/);
    expect(() =>
      writeAgent("runner: sdk\nskills: [a]", {
        a: "---\nname: a\n---\nBody\n",
      }).load(),
    ).toThrow(/description/);
  });

  it("loads the agent's folder as a local plugin, enabling only its skills", () => {
    const id = basename(dir);
    const opts = options(
      writeAgent("runner: sdk\nskills: [research-method]", {
        "research-method": skill("research-method"),
      }),
    );
    expect(opts.plugins).toEqual([
      { type: "local", path: dir, skipMcpDiscovery: true },
    ]);
    expect(opts.skills).toEqual([`${id}:research-method`]);
    expect(opts.settingSources).toEqual([]);
  });

  it("names the skills in the system prompt", () => {
    const spec = writeAgent("runner: sdk\nskills: [research-method]", {
      "research-method": skill("research-method"),
    }).load();
    expect(claudeSystemPrompt(spec, "/w")).toContain(
      `${basename(dir)}:research-method (How to research.)`,
    );
  });

  it("preloads a subagent's listed skills, which must be the agent's own", () => {
    const worker = (skills: string) =>
      `---\nname: research-worker\ndescription: Worker.\nskills: [${skills}]\n---\nWork.\n`;
    const opts = options(
      writeAgent(
        "runner: sdk\nskills: [source-quality]\nsubagents: [research-worker]",
        { "source-quality": skill("source-quality") },
        { "research-worker": worker("source-quality") },
      ),
    );
    expect(opts.agents?.["research-worker"]?.skills).toEqual([
      `${basename(dir)}:source-quality`,
    ]);
    expect(() =>
      writeAgent(
        "runner: sdk\nskills: [source-quality]\nsubagents: [research-worker]",
        { "source-quality": skill("source-quality") },
        { "research-worker": worker("other") },
      ).load(),
    ).toThrow(/'other' is not one of the agent's skills/);
  });
});

describe("shared skills (ADR 0127)", () => {
  // root/agents/lead and root/shared/skills/<name>, as in the project.
  function writeProject(
    frontmatter: string,
    shared: Record<string, string>,
    own: Record<string, string> = {},
    subagents: Record<string, string> = {},
  ) {
    const agentDir = join(dir, "agents", "lead");
    mkdirSync(join(agentDir, "subagents"), { recursive: true });
    writeFileSync(
      join(agentDir, "agent.md"),
      `---\nrunner: claude-sdk\nworkspace: repo\n${frontmatter}\n---\nLead.\n`,
    );
    for (const [name, text] of Object.entries(own)) {
      mkdirSync(join(agentDir, "skills", name), { recursive: true });
      writeFileSync(join(agentDir, "skills", name, "SKILL.md"), text);
    }
    for (const [name, text] of Object.entries(shared)) {
      mkdirSync(join(dir, "shared", "skills", name), { recursive: true });
      writeFileSync(join(dir, "shared", "skills", name, "SKILL.md"), text);
    }
    for (const [name, text] of Object.entries(subagents)) {
      writeFileSync(join(agentDir, "subagents", `${name}.md`), text);
    }
    return new Agent({ dir: agentDir });
  }

  it("loads shared:<name> from shared/skills next to the agent's own", () => {
    const spec = writeProject(
      "skills: [own-one, shared:architecture-fit]",
      { "architecture-fit": skill("architecture-fit", "Size it.") },
      { "own-one": skill("own-one") },
    ).load();
    expect(spec.skills).toEqual([
      { name: "own-one", description: "How to research." },
      {
        name: "shared:architecture-fit",
        description: "Size it.",
        shared: true,
      },
    ]);
  });

  it("refuses a missing shared skill or a bad name", () => {
    expect(() => writeProject("skills: [shared:ghost]", {}).load()).toThrow(
      /no file shared\/skills\/ghost\/SKILL.md/,
    );
    expect(() => writeProject("skills: [other:thing]", {}).load()).toThrow(
      /lowercase letters/,
    );
    expect(() =>
      writeProject("skills: [shared:a]", { a: skill("b") }).load(),
    ).toThrow(/must be 'a'/);
  });

  it("loads shared/ as a second plugin and enables shared:<name>", () => {
    const opts = options(
      writeProject(
        "skills: [own-one, shared:architecture-fit]",
        { "architecture-fit": skill("architecture-fit") },
        { "own-one": skill("own-one") },
      ),
    );
    expect(opts.plugins).toEqual([
      {
        type: "local",
        path: join(dir, "agents", "lead"),
        skipMcpDiscovery: true,
      },
      { type: "local", path: join(dir, "shared"), skipMcpDiscovery: true },
    ]);
    expect(opts.skills).toEqual(["lead:own-one", "shared:architecture-fit"]);
  });

  it("loads only shared/ when the agent has no own skills", () => {
    const opts = options(
      writeProject("skills: [shared:architecture-fit]", {
        "architecture-fit": skill("architecture-fit"),
      }),
    );
    expect(opts.plugins).toEqual([
      { type: "local", path: join(dir, "shared"), skipMcpDiscovery: true },
    ]);
    expect(opts.skills).toEqual(["shared:architecture-fit"]);
  });

  it("names shared skills in the prompt and preloads them into subagents", () => {
    const worker = `---\nname: worker\ndescription: Worker.\nskills: [shared:architecture-fit]\n---\nWork.\n`;
    const agent = writeProject(
      "skills: [shared:architecture-fit]\nsubagents: [worker]",
      { "architecture-fit": skill("architecture-fit", "Size it.") },
      {},
      { worker },
    );
    expect(claudeSystemPrompt(agent.load(), "/w")).toContain(
      "shared:architecture-fit (Size it.)",
    );
    expect(options(agent).agents?.worker?.skills).toEqual([
      "shared:architecture-fit",
    ]);
  });
});

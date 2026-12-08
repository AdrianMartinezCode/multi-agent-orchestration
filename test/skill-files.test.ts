import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { Agent } from "../src/agent.ts";
import { claudeSystemPrompt } from "../src/claude/args.ts";
import { sdkOptions } from "../src/claude/sdk-runner.ts";
import type { OpenTurn } from "../src/turns.ts";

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

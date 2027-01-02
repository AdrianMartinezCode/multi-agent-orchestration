// The plugin docs stay true to the code (ADR 0154, epic E3): the `orchestrate`
// skill names no agent (the roster is read from `list_agents` and
// `list_plugins`) and tells a session the new-project flow, and the guide names
// every plugin tool and every CLI command, with links that resolve.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { PLUGINS_EXTERNAL } from "../src/features/plugins/adapters/in/mcp/plugin.tools.ts";
import { AGENTS } from "./definitions.ts";

const repo = join(import.meta.dirname, "..");
const read = (...p: string[]) => readFileSync(join(repo, ...p), "utf8");

const SKILL = read("plugin", "skills", "orchestrate", "SKILL.md");
const GUIDE = read("docs", "guides", "plugins.md");

const regexEscape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

describe("the orchestrate skill", () => {
  const agents = readdirSync(AGENTS, { withFileTypes: true })
    .filter((d) => d.isDirectory())
    .map((d) => d.name);

  it("has agent folders to compare with", () => {
    expect(agents).toContain("builder");
  });

  it.each(agents)("does not name the agent %s", (id) => {
    const named = new RegExp(`(?<![\\w-])${regexEscape(id)}(?![\\w-])`);
    expect(SKILL).not.toMatch(named);
  });

  it("reads the roster from list_agents and list_plugins", () => {
    expect(SKILL).toContain("list_agents");
    expect(SKILL).toContain("list_plugins");
  });

  it("tells the new-project flow in order, and that trust is the human's", () => {
    // Each step of the flow opens with the tool's name in bold.
    const at = (s: string) => SKILL.indexOf(`**\`${s}`);
    const order = [
      "plugin_format",
      "scaffold_plugin",
      "validate_plugin",
      "register_plugin",
    ].map(at);
    expect(order.every((i) => i >= 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    expect(SKILL).toContain("pnpm cli plugins trust <id>");
    expect(SKILL).toContain("agent.ts");
    expect(SKILL).toContain("events.json");
  });
});

describe("the plugins guide", () => {
  const tools = PLUGINS_EXTERNAL.tools.map((t) => t.name);

  it("covers the six tools", () => {
    expect(tools).toHaveLength(6);
    for (const name of tools) expect(GUIDE).toContain(`\`${name}`);
  });

  it.each([
    "plugins format",
    "plugins scaffold",
    "plugins validate",
    "plugins add",
    "plugins remove",
    "plugins trust",
    "plugins untrust",
    "plugins enable",
    "plugins disable",
  ])("covers the command %s", (cmd) => {
    expect(GUIDE).toContain(cmd);
  });

  it("links the rule catalogue and the decisions", () => {
    expect(GUIDE).toContain("](rule-catalogue.md)");
    expect(GUIDE).toContain("0154-project-plugins.md");
  });

  it("has relative links that resolve to a file", () => {
    const links = [...GUIDE.matchAll(/\]\(([^)#\s]+?)(?:#[^)]*)?\)/g)]
      .map((m) => m[1] as string)
      .filter((l) => !/^[a-z]+:/.test(l));
    expect(links.length).toBeGreaterThan(0);
    const dir = dirname(join(repo, "docs", "guides", "plugins.md"));
    for (const l of links) expect(existsSync(resolve(dir, l)), l).toBe(true);
  });
});

// The skills of the onboarding team hold judgement only (ADR 0160). Format facts
// come live from the plugin_format tool, so a skill may name a catalogue rule
// but never copy its parameters, and the rule must exist in the catalogue.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { RULES_DIR } from "./prolog.ts";

const ROOT = join(import.meta.dirname, "..");
// The onboarding team's skills (ADR 0160, 0165): the lead keeps three, the
// advocate has roster-sizing and the onboard researcher repo-profiling.
const OWNER: Record<string, string> = {
  "repo-profiling": "onboard-researcher",
  "roster-sizing": "advocate",
  proposal: "onboarding-lead",
  "plugin-writing": "onboarding-lead",
  "evaluation-planning": "onboarding-lead",
};
const NAMES = Object.keys(OWNER);
const skillsOf = (agent: string): string =>
  join(ROOT, "agents", agent, "skills");

const catalogue: Record<string, unknown> = JSON.parse(
  readFileSync(join(RULES_DIR, "lib", "catalogue.json"), "utf8"),
);

/** The bus tools and the warning code the skills may name, which are not catalogue rules. */
const TOOLS = new Set([
  "overlaps_core",
  "plugin_format",
  "scaffold_plugin",
  "validate_plugin",
  "list_plugins",
  "register_plugin",
  "land_plugin",
  "ask_human",
  "create_task",
  "repo_commands",
  "repo_outline",
]);

const skill = (name: string): string =>
  readFileSync(join(skillsOf(OWNER[name] as string), name, "SKILL.md"), "utf8");

/** Backticked snake_case words (the shape of a rule or tool name), body only. */
function snakeWords(text: string): string[] {
  const out: string[] = [];
  for (const m of text.matchAll(/`([a-z]+(?:_[a-z]+)+)`/g)) {
    out.push(m[1] as string);
  }
  return out;
}

describe("onboarding team skills", () => {
  it("has exactly the five skills across the three agents, each with a name and description", () => {
    for (const agent of new Set(Object.values(OWNER))) {
      const own = NAMES.filter((n) => OWNER[n] === agent).sort();
      expect(readdirSync(skillsOf(agent)).sort(), agent).toEqual(own);
    }
    for (const name of NAMES) {
      const text = skill(name);
      expect(text, name).toMatch(new RegExp(`^---\\nname: ${name}\\n`));
      expect(text, name).toMatch(/\ndescription: .+\n---\n/);
    }
  });

  it("is a real skill, not a placeholder, and stays short", () => {
    for (const name of NAMES) {
      const text = skill(name);
      expect(text, name).not.toMatch(/placeholder/i);
      expect(text.split("\n").length, name).toBeLessThanOrEqual(80);
      expect(text.length, name).toBeGreaterThan(600);
    }
  });

  it("names a catalogue rule only if it exists in rules/lib/catalogue.json", () => {
    const mentioned = new Set<string>();
    for (const name of NAMES) {
      for (const word of snakeWords(skill(name))) {
        if (TOOLS.has(word)) continue;
        mentioned.add(word);
        expect(Object.keys(catalogue), `${name}: \`${word}\``).toContain(word);
      }
    }
    // plugin-writing points at the least-privilege rules by name
    expect(mentioned.size).toBeGreaterThan(0);
  });

  it("names a tool only from the list the agent is given", () => {
    for (const name of NAMES) {
      for (const m of skill(name).matchAll(/`(mcp__agentbus__\w+)`/g)) {
        const tool = (m[1] as string).replace("mcp__agentbus__", "");
        expect(TOOLS.has(tool), `${name}: ${tool}`).toBe(true);
      }
    }
  });

  it("tells plugin-writing to call plugin_format before it writes", () => {
    const text = skill("plugin-writing");
    expect(text).toMatch(/plugin_format/);
    expect(text).toMatch(/before[^.\n]*(writ|scaffold)/i);
  });

  it("keeps field names and limits out of plugin-writing, they come from plugin_format", () => {
    const text = skill("plugin-writing");
    expect(text).not.toMatch(
      /max_budget_usd|max_concurrent_tasks|accepts_tasks_from/,
    );
  });

  it("gives roster-sizing the four tier estimates of the ADR", () => {
    const text = skill("roster-sizing");
    for (const tier of ["T0", "T1", "T2", "T3"]) expect(text).toContain(tier);
    for (const usd of ["$4", "$7", "$11", "$16"]) expect(text).toContain(usd);
  });

  it("gives the proposal its seven items and the per-agent overlap sentence (ADR 0166)", () => {
    const text = skill("proposal");
    const items = [
      /detected recurring tasks.*evidence/is,
      /proposed plugin agents.*tasks it takes/is,
      /\bteams\b/i,
      /\bworkflows\b/i,
      /core agents reused/i,
      /advocate dropped/i,
      /overlaps_core/,
      /evaluate now or later/i,
      /cost estimate/i,
    ];
    for (const item of items) expect(text).toMatch(item);
    expect(text).toMatch(/could maybe do the same work as/);
    // one question: approve, modify or deny per item, no fourth ask
    expect(text).toMatch(/approve, modify or deny/i);
    expect(text).toMatch(/three things/i);
  });

  it("gives each skill an attribution line where it adapts a source", () => {
    for (const name of NAMES) {
      expect(skill(name), name).toMatch(/^(Adapted from|Idea from) .+/m);
    }
  });
});

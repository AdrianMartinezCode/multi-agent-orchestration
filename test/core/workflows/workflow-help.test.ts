// `workflow` help: the skills' files, for an agent that cannot load skills.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { DEFINITIONS } from "../../definitions.ts";
import { turns } from "./support/workflow-turns.ts";

const skills = join(DEFINITIONS, "shared/skills");
const file = (path: string) => readFileSync(join(skills, path), "utf8");

const TOPICS = [
  ["defining", "defining-workflow-shapes/SKILL.md"],
  ["defining/format", "defining-workflow-shapes/format.md"],
  ["defining/examples", "defining-workflow-shapes/examples.md"],
  ["defining/mistakes", "defining-workflow-shapes/mistakes.md"],
  ["running", "running-workflows/SKILL.md"],
] as const;

function help(args: Record<string, unknown>, path?: "native" | "agentbus") {
  const w = turns();
  // No task: the guides are read anywhere.
  return w.turn({ ...(path && { path }) }).call({ action: "help", ...args });
}

describe.each(["native", "agentbus"] as const)("help on %s", (path) => {
  it.each(TOPICS)("gives %s without front matter", async (topic, name) => {
    const body = file(name).replace(/^---\n[\s\S]*?\n---\n/, "");
    const out = await help({ topic }, path);
    expect(out.trim()).toBe(body.trim());
    expect(out).not.toMatch(/^---\nname:/);
  });
});

describe("help", () => {
  it("lists the topics with a line each", async () => {
    const out = await help({});
    for (const [topic] of TOPICS) {
      expect(out).toMatch(new RegExp(`^- \`${topic}\`: .+$`, "m"));
    }
  });

  it("names the topics for an unknown one", async () => {
    const out = await help({ topic: "../../secrets" });
    expect(out).toContain("`topic` must be one of:");
    expect(out).toContain("defining/format");
  });

  it("has every topic that a skill names", () => {
    const named = TOPICS.flatMap(([, name]) =>
      [
        ...file(name).matchAll(/`(?:topic: )?"(defining[/a-z]*|running)"`/g),
      ].map((m) => m[1] as string),
    );
    expect(named.length).toBeGreaterThan(3);
    const known: readonly string[] = TOPICS.map(([topic]) => topic);
    expect(named.filter((topic) => !known.includes(topic))).toEqual([]);
  });
});

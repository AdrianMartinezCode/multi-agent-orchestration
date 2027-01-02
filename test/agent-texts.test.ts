// Everything an agent is given names only what it has
// (docs/plan/workflow-graphs/w7-cutover.md, "Where it can go wrong"): no old
// tool, no folder of markdown, and no shape or agent that does not exist.
import { type Dirent, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { AGENTS, DEFINITIONS } from "./definitions.ts";

const ROOT = join(import.meta.dirname, "..");
/** The product's source is under the repo's root, the definitions are not. */
const at = (path: string): string =>
  join(path.startsWith("src/") ? ROOT : DEFINITIONS, path);
const DEFAULTS = "src/features/workflows/defaults";
const GIVEN = [
  "agents",
  "teams",
  "shared/skills",
  DEFAULTS,
  // What `scaffold_plugin` writes into a new plugin.
  "src/features/plugins/domain/model/scaffold.ts",
];

// Eval cases are not read: they hold invented agents, and a test that reads
// one has to be a landing test (ADR 0201).
const CASES = /^(?:agents|teams)\/[^/]+\/evals$/;

/** Names that stay, as `<file>: <name>`, each with why. */
const ALLOWED: Record<string, string> = {
  "agents/eval-designer/skills/failure-taxonomy/SKILL.md: step-repetition":
    "a failure label of the taxonomy, not a shape",
};

const OLD: readonly RegExp[] = [
  /\b(?:read_workflow|get_plan|set_plan|update_plan)\b/g,
  /WORKFLOW\.md/g,
  /task-input/g,
  /(?<![\w-])workflows\/[\w<][\w<>./-]*/g,
  /\b(?:checks|protocols|templates)\/[\w<-]+\.md/g,
  /\bWorkflow: ?[\w<`-]+/g,
  /(?:^|, )(?:file|step): [\w<`-]+/gm,
];

const SHAPE_NAMES: readonly RegExp[] = [
  /`((?:quick|dev|verify|adaptive)-change)`/g,
  /`(bug-hunt[a-z-]*|onboard-repo|server-health|eval-review|eval-investigate|step-[a-z-]+)`/g,
  /\bshape `([a-z][a-z0-9-]*)`/g,
  /`([a-z][a-z0-9-]*)` shape\b/g,
];

const AGENT_NAME =
  /`([a-z]+(?:-[a-z]+)*-(?:lead|judge|designer|auditor|researcher|engineer|evaluator|generator|curator|planner|crawler|labeller))`/g;

function files(path: string): string[] {
  if (CASES.test(path)) return [];
  let entries: Dirent[];
  try {
    entries = readdirSync(at(path), { withFileTypes: true });
  } catch {
    return [path];
  }
  return entries.flatMap((e) => files(`${path}/${e.name}`));
}

const read = (file: string): string => readFileSync(at(file), "utf8");

const texts = GIVEN.flatMap(files)
  .filter((f) => /\.(md|json|ts)$/.test(f))
  .map((file) => ({ file, text: read(file) }));

const shapes = new Set(
  readdirSync(at(DEFAULTS))
    .filter((f) => f.endsWith(".json"))
    .map((f) => JSON.parse(read(`${DEFAULTS}/${f}`)).shape.name as string),
);

const agents = new Set(
  readdirSync(AGENTS, { withFileTypes: true })
    .filter((e) => e.isDirectory())
    .map((e) => e.name),
);

function matches(text: string, patterns: readonly RegExp[]): string[] {
  return patterns.flatMap((p) =>
    [...text.matchAll(p)].map((m) => m[1] ?? m[0]),
  );
}

/** The names of a frontmatter list such as `workflows: [a, b]`. */
function listed(text: string, key: string): string[] {
  const line = new RegExp(`^${key}: \\[(.*)\\]$`, "m").exec(
    /^---\n([\s\S]*?)\n---/.exec(text)?.[1] ?? "",
  );
  return (line?.[1] ?? "")
    .split(",")
    .map((n) => n.trim().replace(/^["']|["']$/g, ""))
    .filter(Boolean);
}

const unknown = (found: { file: string; name: string }[]): string[] => [
  ...new Set(
    found
      .map((f) => `${f.file}: ${f.name}`)
      .filter((entry) => !(entry in ALLOWED)),
  ),
];

describe("what agents are given", () => {
  it("is read: prompts, skills, teams, schedules, default shapes and the plugin template", () => {
    const read = texts.map((t) => t.file);
    for (const file of [
      "agents/lead/agent.md",
      "agents/lead/SOUL.md",
      "agents/eval-lead/events.json",
      "teams/dev/team.md",
      "shared/skills/running-workflows/SKILL.md",
      `${DEFAULTS}/dev-change.json`,
      `${DEFAULTS}/dev-change/build.md`,
      "src/features/plugins/domain/model/scaffold.ts",
    ]) {
      expect(read).toContain(file);
    }
    expect(shapes).toContain("quick-change");
    expect(agents).toContain("planner");
  });

  it("finds each old form", () => {
    for (const old of [
      "call `read_workflow` first",
      "`set_plan`",
      "read its WORKFLOW.md",
      "the `task-input` template",
      "see workflows/dev-change/review.md",
      "(`protocols/retry.md`)",
      "Workflow: eval-investigate",
      "`Workflow: <name>, step: plan`",
      "step: review",
    ]) {
      expect(matches(old, OLD), old).not.toEqual([]);
    }
    for (const fine of [
      "Markdown under `teams/` and `shared/` is not docs.",
      "`docs/research/adaptive-workflows/` in this repo",
    ]) {
      expect(matches(fine, OLD), fine).toEqual([]);
    }
  });

  it("names no old tool, folder, file of one or header", () => {
    const found = texts.flatMap(({ file, text }) =>
      matches(text, OLD).map((name) => ({ file, name })),
    );
    expect(unknown(found)).toEqual([]);
  });

  it("names no shape that does not exist", () => {
    const found = texts.flatMap(({ file, text }) =>
      [...matches(text, SHAPE_NAMES), ...listed(text, "workflows")]
        .filter((name) => !shapes.has(name))
        .map((name) => ({ file, name })),
    );
    expect(unknown(found)).toEqual([]);
  });

  it("names no agent that does not exist", () => {
    const found = texts.flatMap(({ file, text }) => {
      const named = [
        ...matches(text, [AGENT_NAME]),
        ...["members", "lead", "accepts_tasks_from", "can_message"]
          .flatMap((key) => listed(text, key))
          .filter((n) => !/[*:]|^human$/.test(n)),
        ...(file.startsWith(`${DEFAULTS}/`) && file.endsWith(".json")
          ? matches(text, [/"agent": "([a-z][a-z0-9-]*)"/g])
          : []),
      ];
      return named
        .filter((name) => !agents.has(name))
        .map((name) => ({ file, name }));
    });
    expect(unknown(found)).toEqual([]);
  });

  it("keeps no allowance that nothing needs", () => {
    for (const entry of Object.keys(ALLOWED)) {
      const [file = "", name = ""] = entry.split(": ");
      expect(read(file), entry).toContain(name);
    }
  });
});

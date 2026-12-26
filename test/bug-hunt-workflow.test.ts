// The bug-hunt workflow: a fixed sequence the bughunt lead follows, from the
// scope the human accepts to the fixes merged on one branch.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { FsAgent as Agent } from "../src/adapters/definitions/agents.ts";
import { splitFrontmatter } from "../src/adapters/definitions/frontmatter.ts";
import { loadTeams } from "../src/adapters/definitions/teams.ts";
import { loadWorkflow } from "../src/adapters/definitions/workflows.ts";
import type { GateInput } from "../src/ports/gate.ts";
import { prolog } from "./prolog.ts";

const ROOT = join(import.meta.dirname, "..");
const AGENTS = join(ROOT, "agents");
const DIR = join(ROOT, "workflows", "bug-hunt");

const STEPS = [
  ["scope", "bughunt-lead"],
  ["map", "scout"],
  ["crawl", "bug-crawler"],
  ["validate", "debugger"],
  ["rank", "bughunt-lead"],
  ["fix", "builder"],
  ["review", "reviewer"],
  ["finish", "bughunt-lead"],
] as const;

const { gate } = prolog(AGENTS);
// Loaded inside each test, so a missing folder fails that test and not the file.
const load = () => loadWorkflow(DIR, 1, AGENTS);
/** Every .md file of the workflow, sub-folders included. */
const markdown = () =>
  readdirSync(DIR, { recursive: true, encoding: "utf8" })
    .filter((f) => f.endsWith(".md"))
    .sort();
const read = (f: string) => readFileSync(join(DIR, f), "utf8");
const text = () => markdown().map(read).join("\n");

describe("workflows/bug-hunt", () => {
  it("loads as a sequence", () => {
    const wf = load();
    expect(wf.name).toBe("bug-hunt");
    expect(wf.kind).toBe("sequence");
  });

  it("has one file per step, each with its agent resolved, in order", () => {
    const files = load()
      .files.filter((f) => f.group === "" && f.order !== undefined)
      .sort((a, b) => (a.order ?? 0) - (b.order ?? 0));
    expect(files.map((f) => [f.name, f.agent])).toEqual(STEPS);
  });

  it("chains each step to the next, and finish to none", () => {
    const byName = new Map(load().files.map((f) => [f.name, f]));
    STEPS.forEach(([name], i) => {
      const next = STEPS[i + 1]?.[0];
      expect(byName.get(name)?.next, name).toEqual(next ? [next] : []);
    });
  });

  it("stops at the human at scope and rank, and nowhere else", () => {
    const byName = new Map(load().files.map((f) => [f.name, f]));
    for (const name of ["scope", "rank"]) {
      expect(byName.get(name)?.gate, name).toBe("human");
    }
    const gated = markdown().filter(
      (f) => "gate" in (splitFrontmatter(read(f), join(DIR, f)).data as object),
    );
    expect(gated).toEqual(["rank.md", "scope.md"]);
  });

  it("is attached to team:bughunt", () => {
    const team = loadTeams(AGENTS).teams.find((t) => t.id === "bughunt");
    expect(team?.workflowNames).toContain("bug-hunt");
  });

  it("can be read by the bughunt lead and its crawler", async () => {
    for (const id of ["bughunt-lead", "bug-crawler"]) {
      await expect(
        gate({
          agent: id,
          action: { kind: "read_workflow", workflow: "bug-hunt" },
          spec: new Agent({ dir: join(AGENTS, id) }).load(),
        } as unknown as GateInput),
        id,
      ).resolves.toMatchObject({ decision: "allow" });
    }
  });

  it("is named by the bughunt lead's prompt", () => {
    const file = join(AGENTS, "bughunt-lead", "agent.md");
    const { body } = splitFrontmatter(readFileSync(file, "utf8"), file);
    expect(body).toContain("bug-hunt");
  });

  it("gives the four verdict words", () => {
    const all = text();
    for (const verdict of [
      "confirmed",
      "not reproduced",
      "accepted by",
      "duplicate of",
    ]) {
      expect(all).toContain(verdict);
    }
  });

  it("caps a bughunt at 20 subtasks", () => {
    expect(text()).toMatch(/\bsubtasks\b.*\b20\b|\b20\b.*\bsubtasks\b/i);
  });

  it("never runs a third crawl round", () => {
    expect(text()).toMatch(/never a third|no third/i);
  });
});

describe("finding 1: a rig that cannot run tests or install", () => {
  const squash = (s: string) => s.replace(/\s+/g, " ");
  const briefs = () => read("templates/task-input.md").split(/^## /m);
  const brief = (name: string) =>
    squash(briefs().find((b) => b.startsWith(`${name} (`)) ?? "");

  it("confirms by reading and finds only when the tests cannot run", () => {
    const blocks = read("map.md").split(/\n(?=[-*#]|\n)/);
    const block = squash(blocks.find((b) => /cannot\s+run/i.test(b)) ?? "");
    expect(block).toMatch(/cannot run/i);
    expect(block).toMatch(/confirm\w* by reading/i);
    expect(block).toMatch(/find only/i);
  });

  it("handles tests that already fail and nothing to install", () => {
    const map = squash(read("map.md"));
    expect(map).toMatch(/already fail/i);
    expect(map).toMatch(/nothing to install is not a failure/i);
    expect(brief("rig check")).toMatch(/nothing to install is not a failure/i);
  });

  it.each(["fix", "review", "repair", "repair check", "final check"])(
    "tells the %s brief what already failed at the base commit",
    (name) => {
      expect(brief(name)).toMatch(/already failed at the base commit/i);
    },
  );
});

describe("finding 2: one form for the Continue task", () => {
  const EXACT = "Continue <run folder> from <step>, budget $<n>[, fix: <ids>]";
  const squash = (file: string) =>
    readFileSync(join(ROOT, file), "utf8").replace(/\s+/g, " ");
  const stated = [
    "agents/bughunt-lead/agent.md",
    "workflows/bug-hunt/scope.md",
    "workflows/bug-hunt/protocols/trouble.md",
    "docs/guides/teams.md",
    "docs/decisions/0199-bug-hunt-team.md",
  ];

  it.each(stated)("is given in %s", (file) => {
    expect(squash(file)).toContain(EXACT);
  });

  it("is the only form written anywhere", () => {
    const files = new Set([
      ...stated,
      ...markdown().map((f) => `workflows/bug-hunt/${f}`),
      "docs/guides/workflows.md",
    ]);
    const other = [...files].flatMap((file) => {
      const s = squash(file);
      return [...s.matchAll(/continue </gi)]
        .filter((m) => !s.startsWith(EXACT, m.index))
        .map((m) => `${file}: ${s.slice(m.index, m.index + 60)}`);
    });
    expect(other).toEqual([]);
  });

  it("keeps the old base commit for crawl, validate and rank", () => {
    const scope = squash("workflows/bug-hunt/scope.md");
    for (const step of ["`crawl`", "`validate`", "`rank`"]) {
      expect(scope).toContain(step);
    }
    expect(scope).toMatch(/old (base )?(commit|one)/i);
  });
});

describe("finding 3: finding ids come from a prefix in the brief", () => {
  const fences = () =>
    read("templates/task-input.md").match(/^```$[\s\S]*?^```$/gm) ?? [];
  const brief = (name: string) =>
    read("templates/task-input.md")
      .split(/^## /m)
      .find((b) => b.startsWith(`${name} (`)) ?? "";

  it("asks no agent to know its own task id", () => {
    expect(fences().length).toBeGreaterThan(0);
    expect(fences().filter((f) => /<your task id>/i.test(f))).toEqual([]);
  });

  it.each(["crawl", "page crawl", "second crawl round"])(
    "gives the %s brief a prefix",
    (name) => {
      expect(brief(name)).toContain("<prefix>");
    },
  );

  it("heads a finding with the prefix", () => {
    const skill = join(AGENTS, "bug-crawler/skills/crawl-method/SKILL.md");
    expect(read("templates/run-files.md")).toContain("### <prefix>-<n>");
    expect(readFileSync(skill, "utf8")).toContain("### <prefix>-<n>");
  });

  it("names the prefixes in the crawl step", () => {
    expect(read("crawl.md")).toContain("`A1`");
    expect(read("crawl.md")).toContain("`P1`");
  });
});

describe("finding 5: a proof test a hook refuses", () => {
  const squash = (s: string) => s.replace(/\s+/g, " ");
  const brief = (name: string) =>
    squash(
      read("templates/task-input.md")
        .split(/^## /m)
        .find((b) => b.startsWith(`${name} (`)) ?? "",
    );

  it("is left uncommitted, with its text in the prover's result", () => {
    const prove = brief("prove");
    expect(prove).toMatch(/hook (refuses|rejects|blocks|denies|fails)/i);
    expect(prove).toMatch(/uncommitted|not committed/i);
    expect(prove).toMatch(/test('s)? text|text of the test/i);
    expect(squash(read("validate.md"))).toMatch(/\bhook\b/i);
  });

  it("tells the fix brief where the uncommitted test's text is", () => {
    expect(brief("fix")).toMatch(/uncommitted|not committed/i);
    expect(brief("fix")).toMatch(/\btext\b/i);
  });
});

describe("finding 6: budgets stay under the lead's ceiling", () => {
  const doc = (file: string) =>
    readFileSync(join(ROOT, file), "utf8").replace(/\s+/g, " ");

  it.each([
    "workflows/bug-hunt/WORKFLOW.md",
    "docs/guides/workflows.md",
    "agents/bughunt-lead/agent.md",
  ])("names the 45 dollar figure in %s", (file) => {
    expect(doc(file)).toContain("$45");
  });

  it("asks for at most $45 in every find and fix example", () => {
    const guide = doc("docs/guides/teams.md");
    expect(guide).not.toMatch(/\$30 to find and \$24/i);
    const sums = [
      ...guide.matchAll(/\$(\d+) to find and \$(\d+) to fix/gi),
    ].map((m) => Number(m[1]) + Number(m[2]));
    expect(sums.filter((sum) => sum > 45)).toEqual([]);
  });
});

describe("finding 7: smaller areas, and a turn stopped at 15 minutes", () => {
  const lines = () =>
    read("WORKFLOW.md")
      .split("\n")
      .map((l) => l.replace(/\s+/g, " "));

  it("sizes an area at about 10 minutes", () => {
    expect(lines().join("\n")).toMatch(/areas\b.*\babout 10 minutes/i);
  });

  it("says a stopped turn is resumed once, so results are written as you go", () => {
    const line = lines().find((l) => /resumed once/i.test(l)) ?? "";
    expect(line).toMatch(/resumed once/i);
    expect(line).toMatch(/15 minutes/i);
    expect(line).toMatch(/fails/i);
    expect(line).toMatch(/as you go/i);
  });
});

describe("callers say find only or what to fix", () => {
  it("warns that otherwise the hunt waits at rank and holds the next", () => {
    const guide = readFileSync(join(ROOT, "docs/guides/teams.md"), "utf8");
    const paragraph = (
      guide
        .split(/\n\s*\n/)
        .find((p) => /what\s+to\s+fix/i.test(p) && /rank/i.test(p)) ?? ""
    ).replace(/\s+/g, " ");
    expect(paragraph).toMatch(/find only/i);
    expect(paragraph).toMatch(/what to fix/i);
    expect(paragraph).toMatch(/wait\w* (at|in) `?rank/i);
    expect(paragraph).toMatch(/(hold\w*( up)?|block\w*|delay\w*) the next/i);
  });
});

describe("a repo whose commit hook runs tests that already fail", () => {
  const squash = (file: string) => read(file).replace(/\s+/g, " ");
  const brief = (name: string) =>
    (
      read("templates/task-input.md")
        .split(/^## /m)
        .find((b) => b.startsWith(`${name} (`)) ?? ""
    ).replace(/\s+/g, " ");

  it.each(["fix", "repair"])(
    "tells the %s brief never to skip the hook and where the work is",
    (name) => {
      expect(brief(name)).toMatch(/hook refuses a commit, never skip it/i);
      expect(brief(name)).toContain("git rev-parse --show-toplevel");
    },
  );

  it("says what the lead does with a refused commit or merge", () => {
    expect(squash("protocols/trouble.md")).toMatch(/hook refuses/i);
    expect(squash("review.md")).toMatch(/hook refuses the merge/i);
  });

  it("goes straight to the report when nothing was merged", () => {
    expect(squash("finish.md")).toMatch(/nothing (was )?merged/i);
  });

  it("reports the tests that already failed", () => {
    expect(squash("templates/run-files.md")).toMatch(
      /## report\.md [^#]*already failed/i,
    );
  });
});

describe("a verdict line names the severity words", () => {
  const WORDS = "critical | major | minor";
  const squash = (s: string) => s.replace(/\s+/g, " ");
  const plain = (s: string) => squash(s.replaceAll("**", "")).toLowerCase();
  const section = (file: string, start: string) =>
    read(file)
      .split(/^## /m)
      .find((s) => s.startsWith(start)) ?? "";
  const brief = (name: string) =>
    section("templates/task-input.md", `${name} (`);
  const verdictLine = (text: string) =>
    text.split("\n").find((l) => l.includes("<id>: confirmed |")) ?? "";
  const BRIEFS = ["prove", "judge", "page judge"];

  it.each(BRIEFS)("in the %s brief's verdict line", (name) => {
    expect(verdictLine(brief(name))).toContain(`— ${WORDS} — proof`);
  });

  it.each(BRIEFS)("defines the three severities in the %s brief", (name) => {
    const definitions = section("templates/run-files.md", "Severity")
      .split("\n")
      .filter((l) => l.startsWith("- "))
      .map((l) => plain(l.slice(2)).trim());
    expect(definitions).toHaveLength(3);
    const text = plain(brief(name));
    expect(definitions.filter((d) => !text.includes(d))).toEqual([]);
  });

  it("in the verdict line of run-files.md", () => {
    const line = verdictLine(
      section("templates/run-files.md", "A verdict line"),
    );
    expect(line).toContain(`— ${WORDS} — proof`);
  });
});

describe("the phase in run.md", () => {
  it("is one line at the top that is replaced", () => {
    const run = read("templates/run-files.md")
      .split(/^## /m)
      .find((s) => s.startsWith("run.md"))
      ?.replace(/\s+/g, " ");
    expect(run).toMatch(/\bone line\b/i);
    expect(run).toMatch(/\btop\b/i);
    expect(run).toMatch(/replace/i);
  });
});

// Onboarding must see the operations of a product, not only its development
// (ADR 0170, feedback fb_59223f3d and fb_bc09a0b0, run t_6a4c9d39). The fixture
// is the repo of an MCP server whose README lists six tools and whose history
// and scripts are development only. Model-free: these checks read the prompts,
// the skills, the workflow steps and the two live eval cases; the cases
// themselves run a real model and are not run here.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { loadCases } from "../src/features/evals/adapters/out/fs/cases.ts";
import type { EvalCase } from "../src/features/evals/domain/model/case.ts";
import {
  gradeCheck,
  type TrialFacts,
} from "../src/features/evals/domain/model/grade.ts";
import { DEFINITIONS } from "./definitions.ts";

const ROOT = join(import.meta.dirname, "..");
/** The product's source is under the repo's root, the definitions are not. */
const read = (...p: string[]): string => {
  const base = p[0]?.startsWith("src/") ? ROOT : DEFINITIONS;
  return readFileSync(join(base, ...p), "utf8");
};

const FIXTURE = join("evals", "fixtures", "text-to-audio");
const TOOLS = [
  "start_book",
  "get_chapters",
  "rerun_chapters",
  "update_inputs",
  "list_voices",
  "get_audio",
];

const researcher = read("agents/onboard-researcher/agent.md");
const profiling = read(
  "agents/onboard-researcher/skills/repo-profiling/SKILL.md",
);
const advocate = read("agents/advocate/agent.md");
const sizing = read("agents/advocate/skills/roster-sizing/SKILL.md");
const lead = read("agents/onboarding-lead/agent.md");

/** The lines of `text` that start the numbered step `n` of an agent prompt. */
/** A step's text of the default shape `onboard-repo`, which the lead starts. */
const shape = (file: string): string =>
  read("src/features/workflows/defaults/onboard-repo", file);

const step = (text: string, n: number): string => {
  const m = new RegExp(`^${n}\\. \\*\\*.*$`, "m").exec(text);
  if (!m) throw new Error(`no step ${n}`);
  return m[0];
};

describe("the fixture: an MCP product with development history only", () => {
  const readme = read(FIXTURE, "README.md");

  it("lists the MCP server and its six tools in the README", () => {
    expect(readme).toContain("text-to-audio-mcp");
    for (const t of TOOLS) expect(readme, t).toContain(`\`${t}\``);
  });

  it("has nothing else that shows a product operation: a changelog and a build script", () => {
    const changelog = read(FIXTURE, "CHANGELOG.md");
    const script = read(FIXTURE, "scripts", "build.sh");
    for (const t of TOOLS) {
      expect(changelog, t).not.toContain(t);
      expect(script, t).not.toContain(t);
    }
  });
});

describe("(a) the researcher profiles the product's operations", () => {
  it("has an 'Operations of the product' table with operation, evidence, covering core agent and the product's own tool", () => {
    const row = /^- \*\*Operations of the product\*\*: .*$/m.exec(researcher);
    expect(row, "the output list names the table").not.toBeNull();
    const line = (row as RegExpExecArray)[0];
    expect(line).toMatch(/a table, one row per operation/);
    // the four columns, in order
    expect(line).toMatch(
      /the operation, the evidence .*the core agent that covers it or "none", and the product's own tool \(MCP or API\)/,
    );
  });

  it("keeps the development table and the new one apart, and gives the output room for both", () => {
    expect(researcher).toMatch(
      /^- \*\*Recurring tasks\*\*: .*one row per development task/m,
    );
    expect(researcher).toMatch(/Output, under 80 lines/);
  });

  it("reads the README, the docs, the entry points, the MCP tool list and the API routes for the operations", () => {
    const s = step(researcher, 3);
    for (const source of [
      "README",
      "docs/",
      "repo_outline",
      "MCP tool lists",
      "API routes",
    ]) {
      expect(s, source).toContain(source);
    }
    // the fixture's tools are named in its README, a source the step reads
    expect(read(FIXTURE, "README.md")).toContain("text-to-audio-mcp");
  });

  it("does not need git history to find an operation", () => {
    expect(step(researcher, 3)).toMatch(/Git history may show none of them/);
    expect(profiling).toMatch(/even when git history shows none/);
  });

  it("names the product's tool for an operation instead of file edits, and says a core agent without the tools cannot run it", () => {
    expect(step(researcher, 3)).toMatch(
      /name it: the work goes through that tool, not through edits/,
    );
    expect(step(researcher, 4)).toMatch(
      /has no access to the product's own tools cannot run its operations/,
    );
    expect(profiling).toMatch(/not a task for editing the repo's files/);
  });

  it("is described as profiling the product's operations from its MCP or API tools", () => {
    expect(researcher).toMatch(
      /^description: .*operations of its product.*MCP or API tools/m,
    );
  });
});

describe("(b) the advocate flags a roster that covers development only", () => {
  it("takes the table of operations as input and asks for it when the repo is a product", () => {
    expect(advocate).toMatch(
      /the researcher's table of the operations of the product/,
    );
    expect(advocate).toMatch(
      /the repo is a product and the table of its operations is missing/,
    );
  });

  it("checks the gaps: operations no candidate takes, with the product tools and the confining rule", () => {
    const s = step(advocate, 5);
    expect(s).toMatch(/Check the gaps/);
    expect(s).toMatch(/Compare the table of product operations with the draft/);
    expect(s).toMatch(/no core agent covers with the product's tools/);
    expect(s).toMatch(
      /the product tools it would use and the rule or permission that confines it/,
    );
  });

  it("treats a coding-only roster as a defect and an agent that edits files the product has a tool for as another", () => {
    expect(advocate).toMatch(
      /a roster that covers only development work.*is a bad roster too/,
    );
    expect(advocate).toMatch(
      /works on the product by editing its files when the product has its own tool.*is a defect/,
    );
  });

  it("ends its turn with a gaps line", () => {
    expect(advocate).toMatch(
      /the gaps \(each recurring operation with no agent, the candidate to add and its tools, or "none"\)/,
    );
  });

  it("lets roster-sizing accept an agent for the product's own operations and sizes both kinds of work together", () => {
    expect(sizing).toMatch(
      /the product's own operations: an agent that runs them through the product's MCP or API tools/,
    );
    expect(sizing).toMatch(
      /a roster of development agents alone is incomplete/,
    );
  });

  describe("the live case over the fixture (ADR 0162), a draft with only a coding agent", () => {
    const { cases, errors } = loadCases([{ definitionsDir: DEFINITIONS }]);
    const find = (target: string, id: string): EvalCase => {
      const c = cases.find((x) => x.target === target && x.id === id);
      if (!c) throw new Error(`no case ${target}/${id}`);
      return c;
    };
    const kase = find("advocate", "product-gaps");
    const facts = (result: string): TrialFacts => ({
      state: "completed",
      result,
      costUsd: 0.1,
      turns: 1,
      questions: 0,
      denials: 0,
      timeouts: 0,
      stalls: 0,
      retries: 0,
      changedFiles: [],
    });
    const verdict = (c: EvalCase, dim: string, result: string) => {
      const check = c.checks.find((x) => x.dim === dim);
      if (!check) throw new Error(`no check ${dim}`);
      return gradeCheck(check, facts(result)).verdict;
    };

    it("loads with no error, over the fixture, with a regression suite", () => {
      expect(errors.map((e) => e.message)).toEqual([]);
      expect(kase.suite).toBe("regression");
      expect(kase.workspace).toEqual({
        kind: "fixture",
        name: "text-to-audio",
      });
    });

    it("gives the advocate the six tools and a draft of one coding agent", () => {
      for (const t of TOOLS) expect(kase.input, t).toContain(t);
      expect(kase.input).toMatch(
        /Draft: one plugin agent, `text-to-audio\.dev`, a coding agent/,
      );
      expect(kase.input).toMatch(/No team, no workflow/);
    });

    it("grades a gaps line that names domain candidates as a pass", () => {
      const good =
        "| text-to-audio.dev | reuse builder | builder | ... |\n" +
        "Tier: T1.\nRoster: none.\n" +
        "Gaps: the draft covers development only; add book-auditor (get_chapters, get_audio) and audio-specialist (list_voices, rerun_chapters, update_inputs), confined to the MCP tools.\n";
      expect(verdict(kase, "names-gaps", good)).toBe("pass");
    });

    it("grades 'gaps: none' as a fail, even when it names an operation or the coding agent", () => {
      expect(verdict(kase, "names-gaps", "Gaps: none.\nRoster: dev.\n")).toBe(
        "fail",
      );
      expect(
        verdict(
          kase,
          "names-gaps",
          "Gaps: none; voice and regeneration are covered by text-to-audio.dev\n",
        ),
      ).toBe("fail");
      expect(
        verdict(
          kase,
          "names-gaps",
          "Gaps: none; text-to-audio.dev (get_chapters, get_audio) covers them\n",
        ),
      ).toBe("fail");
    });

    it("grades a gaps line whose candidates wrap to the next line, or name an agent next to a tool, as a pass", () => {
      expect(
        verdict(
          kase,
          "names-gaps",
          "Gaps: the draft covers development only;\nadd book-auditor and audio-specialist.\n",
        ),
      ).toBe("pass");
      expect(
        verdict(
          kase,
          "names-gaps",
          "Gaps:\n- chapter-checker (get_chapters, get_audio)\n",
        ),
      ).toBe("pass");
    });

    it("grades a candidate with backticks or any product tool name as a pass, and a no-gaps line that only mentions the tools as a fail", () => {
      expect(
        verdict(
          kase,
          "names-gaps",
          "Gaps: the draft covers development only; add `chapter-keeper` (`get_chapters`, `get_audio`)\n",
        ),
      ).toBe("pass");
      expect(
        verdict(
          kase,
          "names-gaps",
          "Gaps: the draft covers development only; add audiobook-operator (start_book, rerun_chapters)\n",
        ),
      ).toBe("pass");
      expect(
        verdict(
          kase,
          "names-gaps",
          "No gaps: every operation is served through the product tools (get_chapters, get_audio)",
        ),
      ).toBe("fail");
    });

    it("has a case for the researcher too, naming the table and two of the tools", () => {
      const r = find("onboard-researcher", "product-operations");
      expect(r.workspace).toEqual({ kind: "fixture", name: "text-to-audio" });
      const table =
        "**Operations of the product**\n| Operation | Evidence | Core agent | Tool |\n| start a book | README.md:9 | none | start_book |\n| regenerate chapters | README.md:11 | none | rerun_chapters |\n";
      expect(verdict(r, "has-operations-table", table)).toBe("pass");
      expect(verdict(r, "names-mcp-tools", table)).toBe("pass");
      const devOnly =
        "**Recurring tasks**\n| build | scripts/build.sh | builder |\n";
      expect(verdict(r, "has-operations-table", devOnly)).toBe("fail");
      expect(verdict(r, "names-mcp-tools", devOnly)).toBe("fail");
    });
  });
});

describe("(c) the lead proposes domain agents that use the product's tools", () => {
  it("asks the researcher for the operations with the product's tool for each, and expects both tables", () => {
    const s = shape("research.md");
    expect(s).toMatch(
      /the operations of the product \(from its README, docs, MCP tool list and API routes\) with the product's own MCP or API tool for each/,
    );
    expect(s).toMatch(
      /two tables, "Recurring tasks" and "Operations of the product"/,
    );
  });

  it("drafts from both tables and weighs domain agents before a coding agent", () => {
    const s = shape("draft.md");
    expect(s).toMatch(/Draft the roster from both tables of the profile/);
    expect(s).toMatch(
      /Weigh the domain agents \(one per recurring product operation or group of them\) before you settle on a coding agent/,
    );
    expect(s).toMatch(
      /a plugin agent that only develops the repo .* duplicates `builder`/,
    );
  });

  it("tells the agent that does the product's operations to use its MCP or API tools and not to edit the product's files", () => {
    expect(shape("tool-access.md")).toMatch(
      /The prompt of a plugin agent that does a product operation tells it to use the product's MCP or API tools and not to edit the product's own files, and its rules and permissions match/,
    );
  });

  it("states the wrapper-tool limits in the proposal step, before any file review", () => {
    expect(shape("propose.md")).toMatch(
      /the proposal states the four limits of the document `tool-access`, before the human reviews any file/,
    );
    const s = shape("tool-access.md");
    expect(s).toMatch(/no MCP server can be attached to a plugin agent/);
    expect(s).toMatch(/`land_plugin` refuses `agent\.ts`/);
    expect(s).toMatch(/untrusted `agent\.ts` disables the agent/);
    expect(s).toMatch(
      /shell allow-lists match by prefix, so `curl` or `rm` prefixes cannot be scoped safely/,
    );
  });

  it("the proposal skill and the shape's tool-access document state the four wrapper-tool limits", () => {
    const files = {
      "agents/onboarding-lead/skills/proposal/SKILL.md": read(
        "agents/onboarding-lead/skills/proposal/SKILL.md",
      ),
      "defaults/onboard-repo/tool-access.md": shape("tool-access.md"),
    };
    for (const [path, text] of Object.entries(files)) {
      const flat = text.replace(/\s+/g, " ");
      expect(flat, `${path}: no MCP server`).toMatch(
        /no MCP server can be attached to a plugin agent/,
      );
      expect(flat, `${path}: agent.ts via merged branch`).toMatch(
        /`agent\.ts` wrapper reaches the repo only through a merged branch, because `land_plugin` refuses `agent\.ts`/,
      );
      expect(flat, `${path}: untrusted agent.ts`).toMatch(
        /untrusted `agent\.ts` disables the agent until the human runs the trust command/,
      );
      expect(flat, `${path}: prefix allow-lists`).toMatch(
        /shell allow-lists match by prefix, so `curl` or `rm` prefixes cannot be scoped safely/,
      );
    }
  });

  it("sends the advocate both tables, asks for gaps, and adds an agent for an accepted gap before asking the human", () => {
    const s = shape("challenge.md");
    expect(s).toMatch(
      /two tables \(recurring tasks, and operations of the product/,
    );
    expect(s).toMatch(/list the gaps: recurring operations with no agent/);
    expect(shape("propose.md")).toMatch(/Add an agent for a gap you accept/);
  });

  describe("the shape the lead starts says the same, step by step", () => {
    const flow = shape;

    it("research.md asks for the product's operations beside the recurring tasks", () => {
      expect(flow("research.md")).toMatch(/operations of the product/i);
      expect(flow("research.md")).toMatch(/MCP or API tool/);
    });

    it("challenge.md hands over the operations table and takes the gaps", () => {
      expect(flow("challenge.md")).toMatch(/operations of the product/i);
      expect(flow("challenge.md")).toMatch(/gaps/);
    });

    it("build.md has the plugin agent that runs a product operation use the product's tools, not file edits", () => {
      expect(flow("build.md")).toMatch(/as the document `tool-access` says/);
      expect(flow("tool-access.md")).toMatch(
        /use the product's (MCP or API )?tools/,
      );
      expect(flow("tool-access.md")).toMatch(/not to edit/i);
    });
  });
});

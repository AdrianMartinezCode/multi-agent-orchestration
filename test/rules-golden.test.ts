// The gate's decisions over the project's real agents/ and teams/, recorded
// before the rules are reorganised into core, features, lib, team and agent
// layers. Every agent folder (sorted) is asked every case in
// test/rules-golden-cases.ts, and each answer is "<decision> <rule>": both
// must stay identical through the reorganisation, except in the commits that
// change a case on purpose.
// GOLDEN_RECORD=1 rewrites test/rules-golden.json (then run pnpm format):
// `pnpm golden:record test/rules-golden.test.ts`.
//
// The specs are read once from agents/ and teams/ as the server reads them,
// so team_member/2 and team_lead/2 exist. The workdir is fixed, so no
// machine path reaches a decision. Editing an agent's frontmatter or rules,
// or a team, changes this golden on purpose: re-record it.
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import type { AgentSpec } from "../src/core/domain/types.ts";
import { golden } from "./features/golden.ts";
import { prolog } from "./prolog.ts";
import { AGENTS, casesFor, specs } from "./rules-golden-cases.ts";

// The gate reads every spec on each decision; reading the agents/ folder
// thousands of times takes minutes, so it is read once here and shared.
vi.mock("../src/adapters/definitions/agents.ts", async (importOriginal) => {
  const real =
    await importOriginal<
      typeof import("../src/adapters/definitions/agents.ts")
    >();
  const cache = new Map<string, AgentSpec[]>();
  return {
    ...real,
    loadSpecs: (root: string, memoryRoot?: string) => {
      const key = `${root}\n${memoryRoot ?? ""}`;
      let specs = cache.get(key);
      if (!specs) {
        specs = real.loadSpecs(root, memoryRoot);
        cache.set(key, specs);
      }
      return specs;
    },
  };
});

const check = golden(join(import.meta.dirname, "rules-golden.json"));

/** Whether the next decision has an approved grant (the `granted` fact). */
let grant = false;
const { gate } = prolog(AGENTS, { granted: () => grant });

describe("the gate's decisions over the real agents/ and teams/", () => {
  it("loads the agents with their teams, as the server does", () => {
    const team = (id: string) => specs.find((s) => s.id === id)?.team;
    expect(team("builder")).toBe("dev");
    expect(team("lead")).toBe("dev");
    expect(team("ml-engineer")).toBe("ml");
    expect(team("ux-evaluator")).toBe("ui");
    expect(team("researcher")).toBeUndefined();
    expect(specs.length).toBeGreaterThan(10);
  });

  it.each(specs.map((s) => [s.id, s] as const))(
    "%s",
    async (id, spec) => {
      const answers: Record<string, string> = {};
      for (const [label, make] of casesFor(id)) {
        const { granted = false, ...made } = make(spec);
        grant = granted;
        const result = await gate({
          agent: id,
          action: { kind: "turn" },
          spec,
          ...made,
        });
        answers[label] = `${result.decision} ${result.rule}`;
      }
      grant = false;
      check(id, answers);
    },
    60_000,
  );
});

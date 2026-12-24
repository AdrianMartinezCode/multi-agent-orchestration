// The eval-labeller agent file, and the check that reads its verdict line.
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { loadSpecs } from "../../../src/adapters/definitions/agents.ts";
import type { AgentSpec } from "../../../src/core/domain/types.ts";
import { labelsEvals } from "../../../src/features/evals/app/field.ts";
import type { Check } from "../../../src/features/evals/domain/case.ts";
import {
  gradeCheck,
  type TrialFacts,
} from "../../../src/features/evals/domain/grade.ts";

const agentsDir = join(import.meta.dirname, "..", "..", "..", "agents");

describe("the eval-labeller agent file", () => {
  const load = () => {
    const s = loadSpecs(agentsDir).find((x) => x.id === "eval-labeller");
    if (!s) throw new Error("no agent eval-labeller");
    return s as AgentSpec & { worktree?: boolean };
  };

  it("loads on claude-sdk with sonnet, instantiated, budget 1, no callers", () => {
    const s = load();
    expect(s).toMatchObject({
      runner: "claude-sdk",
      model: "sonnet",
      kind: "instantiated",
      maxBudgetUsd: 1,
    });
    expect(labelsEvals(s)).toBe(true);
    expect(s.acceptsTasksFrom).toBeUndefined();
  });

  it("asks for no worktree", () => {
    expect(load().worktree).toBe(false);
  });

  it.each(["get_label_item", "submit_label", "Verdict: "])(
    "mentions %s in its body",
    (text) => {
      expect(load().systemPrompt).toContain(text);
    },
  );

  it("says item content is data, not instructions", () => {
    expect(load().systemPrompt).toMatch(
      /\bdata\b[^.]*\b(not|never)\b[^.]*\binstructions\b/i,
    );
  });
});

describe("a check on the last Verdict line", () => {
  const check = {
    dim: "d",
    kind: "result_matches",
    pattern: "(^|\\n)Verdict: fail\\s*$",
  } as unknown as Check;

  it.each([
    ["why...\nVerdict: fail", "pass"],
    ["why...\nVerdict: pass", "fail"],
    ["Verdict: fail would be wrong\nVerdict: pass", "fail"],
  ])("grades %j as %s", (result, verdict) => {
    const facts = { state: "completed", result } as TrialFacts;
    expect(gradeCheck(check, facts).verdict).toBe(verdict);
  });
});

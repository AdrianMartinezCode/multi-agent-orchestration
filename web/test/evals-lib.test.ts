import { describe, expect, it } from "vitest";
import type { EvalRate, EvalWeek } from "../src/evals.ts";
import {
  efficiencyChange,
  heatBucket,
  profileProblem,
  repoRelative,
  signed,
  sinceOf,
  tileText,
  wilson,
} from "../src/evals.ts";

const rate = (pass: number, n: number): EvalRate => ({
  n,
  pass,
  rate: n === 0 ? null : pass / n,
  low: n === 0 ? null : 0.66,
  high: n === 0 ? null : 0.92,
});

describe("tileText (checks 3 and 4)", () => {
  it("writes a percent with x of n and the interval from 5 tasks on", () => {
    expect(tileText(rate(28, 34), "success")).toEqual({
      value: "82%",
      sub: "28 of 34 · 66–92%",
    });
  });
  it("writes x of n, not a percent, below 5", () => {
    const t = tileText(rate(2, 3), "success");
    expect(t.value).toBe("2 of 3");
    expect(t.sub).toContain("n 3");
    expect(t.sub).not.toContain("%");
  });
  it("writes a dash and (n 0) for no data", () => {
    expect(tileText(rate(0, 0), "rating")).toEqual({
      value: "—",
      sub: "No ratings yet (n 0)",
    });
    expect(tileText(rate(0, 0), "success").sub).toBe("No tasks yet (n 0)");
  });
});

describe("heatBucket", () => {
  it("buckets by rate and keeps small and empty apart", () => {
    expect(heatBucket(0.49, 20)).toBe("1");
    expect(heatBucket(0.5, 20)).toBe("2");
    expect(heatBucket(0.7, 20)).toBe("3");
    expect(heatBucket(0.8, 20)).toBe("4");
    expect(heatBucket(0.9, 20)).toBe("5");
    expect(heatBucket(1, 5)).toBe("5");
    expect(heatBucket(1, 4)).toBe("small");
    expect(heatBucket(null, 0)).toBe("none");
  });
});

describe("wilson", () => {
  it("gives the 95% interval", () => {
    const w = wilson(28, 34);
    expect(w.low).toBeCloseTo(0.665, 2);
    expect(w.high).toBeCloseTo(0.92, 2);
    expect(wilson(0, 0)).toEqual({ low: null, high: null });
  });
});

describe("profile errors (check 11)", () => {
  const errors = [
    {
      file: "/home/amart/repo/agents/builder/agent.md",
      field: "eval_profile",
      problem: 'no profile "coder2" in evals/profiles',
    },
  ];
  it("keeps the path from agents/, teams/ or .agentbus/", () => {
    expect(repoRelative("/home/amart/repo/agents/builder/agent.md")).toBe(
      "agents/builder/agent.md",
    );
    expect(repoRelative("/srv/p/.agentbus/agents/x/agent.md")).toBe(
      ".agentbus/agents/x/agent.md",
    );
    expect(repoRelative("/home/amart/other.md")).toBe("other.md");
  });
  it("finds the error of one target and its profile name", () => {
    expect(profileProblem(errors, "builder")).toEqual({
      name: "coder2",
      path: "agents/builder/agent.md",
    });
    expect(profileProblem(errors, "scout")).toBeUndefined();
    expect(
      profileProblem(
        [
          {
            file: "/x/teams/dev/team.md",
            field: "eval_profile",
            problem: 'no profile "t" in evals/profiles',
          },
        ],
        "team:dev",
      )?.path,
    ).toBe("teams/dev/team.md");
  });
});

describe("ranges and changes", () => {
  it("turns a range into a since", () => {
    expect(sinceOf("4w")).toBe("28d");
    expect(sinceOf("8w")).toBe("56d");
    expect(sinceOf("all")).toBeUndefined();
  });
  it("signs every change", () => {
    expect(signed(4, "pts")).toBe("+4 pts");
    expect(signed(-1.5, "pts")).toBe("−1.5 pts");
    expect(signed(0, "pts")).toBe("0 pts");
  });
  it("compares efficiency with the weeks before, direction coloured by good or bad", () => {
    const week = (cost: number, tasks: number): EvalWeek =>
      ({
        week: "2026-11-02",
        tasks,
        canceled: 0,
        efficiency: {
          costPerSuccessUsd: cost,
          turnsPerTask: 10,
          toolCallsPerTask: 20,
          medianWallSeconds: 60,
        },
      }) as EvalWeek;
    const change = efficiencyChange(
      {
        costPerSuccessUsd: 0.8,
        turnsPerTask: 10,
        toolCallsPerTask: 20,
        medianWallSeconds: 60,
      },
      [week(1, 2), week(1, 2)],
    );
    expect(change.cost).toEqual({ text: "−$0.20", tone: "good" });
    expect(change.turns?.tone).toBe("flat");
    expect(efficiencyChange(null, [])).toEqual({});
  });
});

// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AgentEvals } from "../src/components/evals/AgentEvals.tsx";
import {
  calibrationText,
  type EvalCalibrationRow,
  type EvalScorecard,
  rateFrom,
} from "../src/evals.ts";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const row = (o: Partial<EvalCalibrationRow>): EvalCalibrationRow => ({
  rubric: "overall",
  rubricSha: "abcdef1234567890",
  judgeModel: "groq-oss",
  n: 31,
  tp: 18,
  fn: 3,
  tn: 10,
  fp: 0,
  unknown: 0,
  tpr: 0.86,
  tnr: 0.83,
  kappa: 0.69,
  calibrated: true,
  reason: null,
  humanLabels: 31,
  agentLabels: 0,
  basis: "human",
  agentModels: [],
  ...o,
});

describe("calibrationText", () => {
  it("reads calibrated with TPR, TNR, kappa and n", () => {
    expect(calibrationText(row({}))).toEqual({
      calibrated: true,
      text: "calibrated · TPR 0.86 · TNR 0.83 · κ 0.69 · n 31",
    });
  });

  it("says how many labels are an agent's when they are not all human", () => {
    const text = (agentLabels: number, humanLabels: number) =>
      calibrationText(
        row({
          n: 20,
          agentLabels,
          humanLabels,
          basis: humanLabels === 0 ? "agent" : "mixed",
          agentModels: ["opus"],
        }),
      ).text;
    expect(text(18, 2)).toBe(
      "calibrated · TPR 0.86 · TNR 0.83 · κ 0.69 · n 20",
    );
    expect(text(20, 0)).toBe(
      "calibrated on agent labels · TPR 0.86 · TNR 0.83 · n 20",
    );
  });

  it("counts the dev labels still needed under 20", () => {
    expect(
      calibrationText(
        row({
          n: 12,
          calibrated: false,
          reason: "n < 20",
          tpr: 0.5,
          tnr: null,
          kappa: null,
        }),
      ),
    ).toEqual({
      calibrated: false,
      text: "needs 8 more dev labels (12 of 20)",
    });
  });

  it("names the rate that falls short once there are 20", () => {
    const t = calibrationText(
      row({ n: 25, calibrated: false, reason: "TPR < 0.8", tpr: 0.62 }),
    );
    expect(t.calibrated).toBe(false);
    expect(t.text).toContain("TPR < 0.8");
    expect(t.text).toContain("n 25");
  });
});

/** Answers by path. */
function serve(answers: Record<string, unknown>) {
  vi.stubGlobal("fetch", async (input: RequestInfo | URL) => {
    const hit = answers[String(input).split("?")[0] as string];
    return hit === undefined
      ? new Response(JSON.stringify({ error: "nope" }), { status: 404 })
      : new Response(JSON.stringify(hit));
  });
}

describe("an uncalibrated judge tile in the drawer (check 5)", () => {
  const card = {
    target: "writer",
    profile: "writer",
    dimensions: ["success", "covers-request", "sourced-claims"],
    total: {
      week: "all",
      tasks: 20,
      canceled: 0,
      success: { ...rateFrom(16, 20), failed: 4 },
      judged: {
        "covers-request": {
          ...rateFrom(9, 12),
          rubric: "covers-request",
          calibrated: false,
        },
        "sourced-claims": {
          ...rateFrom(18, 24),
          rubric: "sourced-claims",
          calibrated: true,
        },
      },
    },
    weeks: [],
    versions: [],
  } as unknown as EvalScorecard;

  it("is dashed, grey, with ~, a chip and a Label link to that rubric", async () => {
    serve({
      "/api/evals/scorecards": {
        since: null,
        bucket: "week",
        scorecards: [card],
        errors: [],
      },
      "/api/evals/calibration": [
        row({
          rubric: "covers-request",
          n: 12,
          calibrated: false,
          reason: "n < 20",
        }),
        row({ rubric: "sourced-claims" }),
      ],
    });
    const { container } = render(<AgentEvals target="writer" name="Writer" />);
    await screen.findByText("Covers request");
    const tiles = [...container.querySelectorAll(".ev-tile")];
    const uncal = tiles.find((t) => t.textContent?.includes("Covers request"));
    expect(uncal?.classList.contains("uncalibrated")).toBe(true);
    expect(uncal?.querySelector(".ev-tile-value")?.textContent).toMatch(/^~/);
    expect(uncal?.querySelector(".ev-chip.dashed")?.textContent).toBe(
      "uncalibrated",
    );
    // The labels come from a second request, which lands after the tile.
    await waitFor(() =>
      expect(uncal?.textContent).toContain("12 of 20 labels"),
    );
    expect(uncal?.querySelector("a")?.getAttribute("href")).toBe(
      "/evals/labels?rubric=covers-request",
    );
    const cal = tiles.find((t) => t.textContent?.includes("Sourced claims"));
    expect(cal?.classList.contains("uncalibrated")).toBe(false);
    expect(cal?.querySelector(".ev-tile-value")?.textContent).not.toMatch(/~/);
    expect(cal?.querySelector(".ev-chip")?.textContent).toBe("judge");
  });
});

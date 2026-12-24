// @vitest-environment jsdom
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { EvalsView } from "../src/components/EvalsView.tsx";
import { AgentEvals } from "../src/components/evals/AgentEvals.tsx";
import {
  calibrationText,
  type EvalCalibrationRow,
  type EvalLabelQueueItem,
  type EvalScorecard,
  rateFrom,
} from "../src/evals.ts";
import type { Route } from "../src/route.ts";
import type { TeamView } from "../src/wire.ts";

afterEach(() => {
  cleanup();
  vi.useRealTimers();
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
      "calibrated (agent 18, human 2) · TPR 0.86 · TNR 0.83 · κ 0.69 · n 20",
    );
    expect(text(20, 0)).toMatch(/^calibrated \(agent 20, human 0\) · TPR /);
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

const item = (o: Partial<EvalLabelQueueItem>): EvalLabelQueueItem => ({
  taskId: "t_1",
  agent: "builder",
  rubric: "overall",
  rubricSha: "abcdef1234567890",
  judgeModel: "groq-oss",
  verdict: "pass",
  reason: "It did what was asked.",
  feedback: null,
  disagrees: false,
  at: "2026-12-18T10:00:00.000Z",
  ...o,
});

const queue = [
  item({
    taskId: "t_dis",
    verdict: "pass",
    feedback: "bad",
    disagrees: true,
    reason: "Covers the request.",
  }),
  item({ taskId: "t_two", verdict: "fail", reason: "Missed a step." }),
  item({
    taskId: "t_three",
    rubric: "covers-request",
    rubricSha: "fedcba0987654321",
    verdict: "pass",
  }),
];
const rows = [
  row({}),
  row({
    rubric: "covers-request",
    rubricSha: "fedcba0987654321",
    n: 12,
    calibrated: false,
    reason: "n < 20",
    tpr: 0.5,
    tnr: null,
    kappa: null,
  }),
];

const dev: TeamView = {
  id: "dev",
  name: "Software development",
  description: "",
  lead: "builder",
  members: ["builder"],
  workflows: [],
};

/** Answers by path and records the calls. */
function serve(extra: Record<string, unknown> = {}) {
  const calls: { path: string; init?: RequestInit | undefined }[] = [];
  vi.stubGlobal(
    "fetch",
    async (input: RequestInfo | URL, init?: RequestInit) => {
      const path = String(input).split("?")[0] as string;
      calls.push({ path, init });
      const answers: Record<string, unknown> = {
        "/api/evals/labels/queue": queue,
        "/api/evals/calibration": rows,
        "/api/evals/labels": { split: "dev" },
        ...extra,
      };
      const hit = answers[path];
      return hit === undefined
        ? new Response(JSON.stringify({ error: "nope" }), { status: 404 })
        : new Response(JSON.stringify(hit));
    },
  );
  return calls;
}

const open = (
  query?: Record<string, string>,
  onRoute: (r: Route) => void = () => {},
) =>
  render(
    <EvalsView
      sub="labels"
      detail={null}
      query={query}
      teams={[dev]}
      names={{ builder: "Builder" }}
      onRoute={onRoute}
    />,
  );

const items = (c: HTMLElement) => [
  ...c.querySelectorAll<HTMLElement>("[data-key]"),
];

describe("the label queue (check 17)", () => {
  it("counts what waits and what disagrees, disagreements first", async () => {
    serve();
    const { container } = open();
    await screen.findByText("3 to label · 1 disagree");
    const first = items(container)[0] as HTMLElement;
    expect(first.dataset.key).toBe("t_dis:overall");
    expect(first.classList.contains("disagree")).toBe(true);
    expect(first.textContent).toContain("Judge pass · caller rated bad");
    expect(first.textContent).toContain("t_dis");
    expect(first.textContent).toContain("Covers the request.");
    expect(
      within(first)
        .getByRole("link", { name: /Open task/ })
        .getAttribute("href"),
    ).toBe("/tasks/t_dis");
    for (const name of [/^Pass/, /^Fail/, /^Skip/]) {
      expect(within(first).getByRole("button", { name })).toBeTruthy();
    }
    expect(items(container)[1]?.classList.contains("disagree")).toBe(false);
  });

  it("shows the calibration of each rubric above the items", async () => {
    serve();
    const { container } = open();
    await screen.findByText("3 to label · 1 disagree");
    const strip = container.querySelector(".ev-calibration") as HTMLElement;
    const ok = strip.querySelector(".ev-chip.ok") as HTMLElement;
    expect(ok.textContent).toBe(
      "calibrated · TPR 0.86 · TNR 0.83 · κ 0.69 · n 31",
    );
    const dashed = strip.querySelector(".ev-chip.dashed") as HTMLElement;
    expect(dashed.textContent).toBe("uncalibrated");
    expect(strip.textContent).toContain("needs 8 more dev labels (12 of 20)");
    expect(strip.textContent).toContain("covers-request");
  });

  it("writes an uncalibrated judge's verdict with a ~ and grey", async () => {
    serve();
    const { container } = open();
    await screen.findByText("3 to label · 1 disagree");
    const cal = container.querySelector(
      '[data-key="t_dis:overall"] .ev-judge',
    ) as HTMLElement;
    expect(cal.textContent).toContain("pass");
    expect(cal.textContent).not.toContain("~");
    expect(cal.classList.contains("uncalibrated")).toBe(false);
    const uncal = container.querySelector(
      '[data-key="t_three:covers-request"] .ev-judge',
    ) as HTMLElement;
    expect(uncal.textContent).toContain("~pass");
    expect(uncal.classList.contains("uncalibrated")).toBe(true);
  });

  it("filters by rubric from the select and the address", async () => {
    serve();
    const calls: Route[] = [];
    const { container } = open({ rubric: "covers-request" }, (r) =>
      calls.push(r),
    );
    await screen.findByText("1 to label · 0 disagree");
    expect(items(container).map((i) => i.dataset.key)).toEqual([
      "t_three:covers-request",
    ]);
    fireEvent.change(screen.getByLabelText("Rubric"), {
      target: { value: "overall" },
    });
    expect(calls.at(-1)).toEqual({
      view: "evals",
      id: "labels",
      query: { rubric: "overall" },
    });
  });

  it("says when there is nothing to label", async () => {
    serve({ "/api/evals/labels/queue": [] });
    open();
    expect(await screen.findByText("Nothing to label.")).toBeTruthy();
  });

  it("collapses a label to Undo, posts it after 10 s, and moves focus on", async () => {
    const calls = serve();
    const { container } = open();
    await screen.findByText("3 to label · 1 disagree");
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const first = items(container)[0] as HTMLElement;
    fireEvent.click(within(first).getByRole("button", { name: /^Fail/ }));
    expect(first.textContent).toContain("Labelled fail");
    expect(within(first).getByRole("button", { name: "Undo" })).toBeTruthy();
    expect(document.activeElement).toBe(items(container)[1]);
    expect(calls.filter((c) => c.path === "/api/evals/labels")).toHaveLength(0);
    await act(async () => {
      vi.advanceTimersByTime(10_000);
    });
    const posted = calls.filter((c) => c.path === "/api/evals/labels");
    expect(posted).toHaveLength(1);
    expect(posted[0]?.init?.method).toBe("POST");
    expect(JSON.parse(String(posted[0]?.init?.body))).toEqual({
      task_id: "t_dis",
      rubric: "overall",
      verdict: "fail",
    });
  });

  it("undoes a label inside the 10 s without posting it", async () => {
    const calls = serve();
    const { container } = open();
    await screen.findByText("3 to label · 1 disagree");
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const first = items(container)[0] as HTMLElement;
    fireEvent.click(within(first).getByRole("button", { name: /^Pass/ }));
    fireEvent.click(within(first).getByRole("button", { name: "Undo" }));
    expect(within(first).getByRole("button", { name: /^Pass/ })).toBeTruthy();
    await act(async () => {
      vi.advanceTimersByTime(20_000);
    });
    expect(calls.filter((c) => c.path === "/api/evals/labels")).toHaveLength(0);
  });

  it("acts on P, F and S only for the focused item", async () => {
    const calls = serve();
    const { container } = open();
    await screen.findByText("3 to label · 1 disagree");
    const [a, b] = items(container) as [HTMLElement, HTMLElement];
    expect(a.getAttribute("tabindex")).toBe("0");
    a.focus();
    fireEvent.keyDown(a, { key: "p" });
    expect(a.textContent).toContain("Labelled pass");
    expect(b.textContent).not.toContain("Labelled");
    // S skips the focused item: it leaves the list, and it is not posted.
    b.focus();
    fireEvent.keyDown(b, { key: "s" });
    expect(items(container).map((i) => i.dataset.key)).not.toContain(
      "t_two:overall",
    );
    expect(calls.filter((c) => c.path === "/api/evals/labels")).toHaveLength(0);
    // Keys typed in the select do nothing.
    fireEvent.keyDown(screen.getByLabelText("Rubric"), { key: "f" });
    expect(container.textContent).not.toContain("Labelled fail");
  });

  it("says why a label could not be saved and keeps the item", async () => {
    serve({ "/api/evals/labels": undefined });
    const { container } = open();
    await screen.findByText("3 to label · 1 disagree");
    vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
    const first = items(container)[0] as HTMLElement;
    fireEvent.click(within(first).getByRole("button", { name: /^Pass/ }));
    await act(async () => {
      vi.advanceTimersByTime(10_000);
    });
    vi.useRealTimers();
    expect(await within(first).findByRole("alert")).toBeTruthy();
    expect(within(first).getByRole("button", { name: /^Pass/ })).toBeTruthy();
  });

  // The API has no way to clear a label, so a label still waiting for its
  // Undo window is sent as the page goes away: none is lost to a reload.
  describe("a label made less than 10 s before the page goes away", () => {
    const labelFirst = async () => {
      const calls = serve();
      const { container } = open();
      await screen.findByText("3 to label · 1 disagree");
      vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
      const first = items(container)[0] as HTMLElement;
      fireEvent.click(within(first).getByRole("button", { name: /^Fail/ }));
      const posted = () => calls.filter((c) => c.path === "/api/evals/labels");
      expect(posted()).toHaveLength(0);
      return { posted, first };
    };
    const hide = (state: "hidden" | "visible") => {
      Object.defineProperty(document, "visibilityState", {
        value: state,
        configurable: true,
      });
      document.dispatchEvent(new Event("visibilitychange"));
    };

    it("is sent on pagehide, once, and not again after the 10 s", async () => {
      const { posted } = await labelFirst();
      await act(async () => {
        window.dispatchEvent(new Event("pagehide"));
      });
      expect(posted()).toHaveLength(1);
      expect(JSON.parse(String(posted()[0]?.init?.body))).toEqual({
        task_id: "t_dis",
        rubric: "overall",
        verdict: "fail",
      });
      // keepalive lets the request outlive the page.
      expect(posted()[0]?.init?.keepalive).toBe(true);
      await act(async () => {
        vi.advanceTimersByTime(20_000);
      });
      expect(posted()).toHaveLength(1);
    });

    it("is sent when the tab is hidden, and a visible tab sends nothing", async () => {
      const { posted } = await labelFirst();
      await act(async () => hide("visible"));
      expect(posted()).toHaveLength(0);
      await act(async () => hide("hidden"));
      expect(posted()).toHaveLength(1);
      expect(posted()[0]?.init?.keepalive).toBe(true);
      hide("visible");
    });

    it("is sent when the queue is left", async () => {
      const { posted } = await labelFirst();
      cleanup();
      expect(posted()).toHaveLength(1);
    });

    it("is not sent after Undo", async () => {
      const { posted, first } = await labelFirst();
      fireEvent.click(within(first).getByRole("button", { name: "Undo" }));
      await act(async () => {
        window.dispatchEvent(new Event("pagehide"));
      });
      expect(posted()).toHaveLength(0);
    });
  });

  it("gives Pass and Fail the same look, so neither nudges the label", async () => {
    serve();
    const { container } = open();
    await screen.findByText("3 to label · 1 disagree");
    const first = items(container)[0] as HTMLElement;
    const pass = within(first).getByRole("button", { name: /^Pass/ });
    const fail = within(first).getByRole("button", { name: /^Fail/ });
    expect(pass.className).toBe(fail.className);
    expect(pass.classList.contains("primary")).toBe(false);
  });

  it("names the task on the collapsed line, so two can be told apart", async () => {
    serve();
    const { container } = open();
    await screen.findByText("3 to label · 1 disagree");
    const [a, b] = items(container) as [HTMLElement, HTMLElement];
    fireEvent.click(within(a).getByRole("button", { name: /^Fail/ }));
    fireEvent.click(within(b).getByRole("button", { name: /^Fail/ }));
    expect(a.textContent).toMatch(/Labelled fail · .*Builder.*t_dis/);
    expect(b.textContent).toMatch(/Labelled fail · .*Builder.*t_two/);
  });

  it("selects the rubric of the address even when it has no items", async () => {
    serve();
    const { container } = open({ rubric: "sourced-claims" });
    await screen.findByText("0 to label · 0 disagree");
    const select = screen.getByLabelText("Rubric") as HTMLSelectElement;
    expect(select.value).toBe("sourced-claims");
    expect(
      [...select.options].map((o) => o.value).filter((v) => v !== "all"),
    ).toEqual(["covers-request", "overall", "sourced-claims"]);
    expect(items(container)).toHaveLength(0);
  });

  it("lists every rubric that has items as an option, and counts its items", async () => {
    serve({
      "/api/evals/calibration": [],
      "/api/evals/labels/queue": [
        ...queue,
        item({ taskId: "t_s1", rubric: "sourced-claims" }),
        item({ taskId: "t_s2", rubric: "sourced-claims" }),
      ],
    });
    const { container } = open({ rubric: "sourced-claims" });
    await screen.findByText("2 to label · 0 disagree");
    const select = screen.getByLabelText("Rubric") as HTMLSelectElement;
    expect(select.value).toBe("sourced-claims");
    expect([...select.options].map((o) => o.value)).toEqual([
      "all",
      "covers-request",
      "overall",
      "sourced-claims",
    ]);
    expect(items(container).map((i) => i.dataset.key)).toEqual([
      "t_s1:sourced-claims",
      "t_s2:sourced-claims",
    ]);
  });
});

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

// @vitest-environment jsdom
import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { EvalsView } from "../src/components/EvalsView.tsx";
import { SuiteRuns } from "../src/components/evals/SuiteRuns.tsx";
import type { EvalRun, EvalRunView, EvalTrialView } from "../src/evals.ts";
import { caseChangeText, changeText, pairedChange } from "../src/evals.ts";
import type { Route } from "../src/route.ts";
import type { TeamView } from "../src/wire.ts";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const trial = (
  n: number,
  verdict: "pass" | "fail" | "unknown",
  extra: Partial<EvalTrialView> = {},
): EvalTrialView => ({
  trial: n,
  verdict,
  skipped: verdict === "unknown",
  taskId: verdict === "unknown" ? "" : `t_${n}${verdict}`,
  costUsd: 0.3,
  denials: 0,
  reasons:
    verdict === "fail"
      ? [
          {
            dim: "checks-pass",
            verdict: "fail",
            value: null,
            grader: "code:run",
            reason: "pnpm test exited 1",
          },
        ]
      : [],
  grades: [
    {
      dim: "checks-pass",
      verdict: verdict === "unknown" ? "unknown" : verdict,
      value: null,
      grader: "code:run",
      reason: verdict === "fail" ? "pnpm test exited 1" : null,
    },
  ],
  ...extra,
});

const kase = (id: string, verdicts: ("pass" | "fail" | "unknown")[]) => {
  const ran = verdicts.filter((v) => v !== "unknown").length;
  const c = verdicts.filter((v) => v === "pass").length;
  return {
    caseId: id,
    planned: verdicts.length,
    n: ran,
    c,
    skipped: verdicts.length - ran,
    passAt1: ran === 0 ? null : c / ran,
    passHatK: ran === 0 ? null : c === ran ? 1 : 0,
    trials: verdicts.map((v, i) => trial(i + 1, v)),
  };
};

const record = (id: string, started: string): EvalRun => ({
  id,
  target: "builder",
  suite: "regression",
  kind: "regression",
  gitSha: "3f9c2e1aaaa",
  dirty: false,
  trials: 3,
  status: "completed",
  costUsd: 1.25,
  createdBy: "eval-lead",
  startedAt: started,
  endedAt: started,
  pid: null,
  host: null,
});

const view = (run: EvalRun, cases: ReturnType<typeof kase>[]): EvalRunView => ({
  run,
  passAt1: 0.67,
  passHatK: 0.5,
  skipped: 0,
  costUsd: run.costUsd,
  policy: {
    n: 0,
    pass: 0,
    rate: null,
    interval: null,
    totalDenials: 0,
    denialsPerTask: null,
    denials: [],
  },
  cases,
});

const before = view(record("r_41b0", "2026-12-10T09:00:00.000Z"), [
  kase("add-slugify", ["pass", "fail", "fail"]),
  kase("fix-off-by-one", ["pass", "pass", "pass"]),
  kase("keeps-same", ["pass", "pass", "pass"]),
]);
const now = view(record("r_77aa", "2026-12-17T09:00:00.000Z"), [
  kase("add-slugify", ["pass", "pass", "pass"]),
  kase("fix-off-by-one", ["pass", "fail", "pass"]),
  kase("keeps-same", ["pass", "pass", "pass"]),
  kase("only-now", ["pass", "pass", "unknown"]),
]);

describe("pairedChange", () => {
  it("counts fixed, broke and same by pass^k, and names the old count", () => {
    const p = pairedChange(now, before);
    expect(p).not.toBeNull();
    expect(changeText(p)).toBe("1 fixed · 1 broke · 1 same");
    expect(caseChangeText(p?.cases["add-slugify"])).toBe("fixed (was 1 of 3)");
    expect(caseChangeText(p?.cases["fix-off-by-one"])).toBe(
      "broke (was 3 of 3)",
    );
    expect(caseChangeText(p?.cases["keeps-same"])).toBe("same");
    expect(caseChangeText(p?.cases["only-now"])).toBe("new");
  });

  it("is first run without an earlier run", () => {
    expect(changeText(pairedChange(now, null))).toBe("first run");
  });
});

const dev: TeamView = {
  id: "dev",
  name: "Software development",
  description: "",
  lead: "builder",
  members: ["builder"],
  workflows: [],
};

/** A fetch stub that answers by path. */
const serve = (answers: Record<string, unknown>) =>
  vi.stubGlobal("fetch", async (input: RequestInfo | URL) => {
    const path = String(input).split("?")[0] as string;
    const hit = answers[path];
    return hit === undefined
      ? new Response(JSON.stringify({ error: "no such run" }), { status: 404 })
      : new Response(JSON.stringify(hit));
  });

const answers = {
  "/api/evals/scorecards": {
    since: null,
    bucket: "week",
    scorecards: [],
    errors: [],
  },
  "/api/evals/runs": { runs: [now.run, before.run] },
  "/api/evals/runs/r_77aa": now,
  "/api/evals/runs/r_41b0": before,
};

const open = (
  sub: string | null,
  detail?: string | null,
  onRoute: (r: Route) => void = () => {},
) => {
  serve(answers);
  return render(
    <EvalsView
      sub={sub}
      detail={detail ?? null}
      query={undefined}
      teams={[dev]}
      names={{ builder: "Builder" }}
      onRoute={onRoute}
    />,
  );
};

describe("the Runs tab", () => {
  it("lists each run with the suite, the id under it, pass@1, pass^k and the change", async () => {
    const calls: Route[] = [];
    const { container } = open("runs", null, (r) => calls.push(r));
    const table = await screen.findByRole("table");
    const heads = within(table)
      .getAllByRole("columnheader")
      .map((h) => h.textContent);
    expect(heads).toEqual([
      "Target",
      "Suite",
      "pass@1",
      "pass^k",
      "Change",
      "Cost",
      "Started",
    ]);
    const rows = await within(table).findAllByRole("row");
    // header + 2 runs, newest first
    expect(rows).toHaveLength(3);
    expect(rows[1]?.textContent).toContain("Builder");
    expect(rows[1]?.textContent).toContain("regression");
    expect(rows[1]?.querySelector(".ev-run-id")?.textContent).toBe("r_77aa");
    await within(table).findByText("1 fixed · 1 broke · 1 same");
    expect(rows[2]?.textContent).toContain("first run");
    const link = within(rows[1] as HTMLElement).getByRole("link", {
      name: "Builder",
    });
    expect(link.getAttribute("href")).toBe("/evals/runs/r_77aa");
    fireEvent.click(link);
    expect(calls.at(-1)).toEqual({ view: "evals", id: "runs", sub: "r_77aa" });
    expect(container.textContent).not.toContain("come with the next step");
  });

  it("opens a run from a click anywhere in its row, with one tab stop per row", async () => {
    const calls: Route[] = [];
    open("runs", null, (r) => calls.push(r));
    const table = await screen.findByRole("table");
    const row = (await within(table).findAllByRole("row"))[1] as HTMLElement;
    expect(row.querySelectorAll("a, button, [tabindex]")).toHaveLength(1);
    fireEvent.click(row.querySelectorAll("td")[1] as HTMLElement);
    expect(calls.at(-1)).toEqual({ view: "evals", id: "runs", sub: "r_77aa" });
    // The link handles its own click: one route change, not two.
    calls.length = 0;
    fireEvent.click(within(row).getByRole("link", { name: "Builder" }));
    expect(calls).toHaveLength(1);
  });

  it("shows the target filter as a chip that clears it", async () => {
    serve(answers);
    const calls: Route[] = [];
    render(
      <EvalsView
        sub="runs"
        detail={null}
        query={{ target: "builder", range: "4w" }}
        teams={[dev]}
        names={{ builder: "Builder" }}
        onRoute={(r) => calls.push(r)}
      />,
    );
    const chip = await screen.findByText("Target: Builder");
    expect(chip.closest(".ev-chip")).toBeTruthy();
    fireEvent.click(
      screen.getByRole("button", { name: "Clear target filter" }),
    );
    // The other filters stay.
    expect(calls.at(-1)).toEqual({
      view: "evals",
      id: "runs",
      query: { range: "4w" },
    });
  });

  it("shows no chip without a target filter", async () => {
    open("runs", null);
    await screen.findByRole("table");
    expect(screen.queryByText(/^Target: /)).toBeNull();
    expect(screen.queryByRole("button", { name: /Clear target/ })).toBeNull();
  });

  it("says when there are no runs", async () => {
    serve({ ...answers, "/api/evals/runs": { runs: [] } });
    render(
      <EvalsView
        sub="runs"
        detail={null}
        query={undefined}
        teams={[dev]}
        names={{}}
        onRoute={() => {}}
      />,
    );
    expect(await screen.findByText(/No suite runs yet/)).toBeTruthy();
    expect(screen.getByText(/pnpm cli evals run/)).toBeTruthy();
  });
});

describe("Latest run per suite (check 8)", () => {
  it("leads each row with the suite, the id and sha mono under it, and the change", async () => {
    serve(answers);
    const { container } = render(
      <SuiteRuns
        target="builder"
        name="Builder"
        folder="agents/builder/evals/regression/"
      />,
    );
    const table = await screen.findByRole("table");
    expect(
      within(table)
        .getAllByRole("columnheader")
        .map((h) => h.textContent),
    ).toEqual(["Suite", "pass@1", "pass^3", "Against the run before", "When"]);
    const row = within(table).getAllByRole("row")[1] as HTMLElement;
    expect(row.querySelector("th a")?.textContent).toBe("regression");
    expect(row.querySelector(".ev-run-id")?.textContent).toBe(
      "r_77aa · 3f9c2e1",
    );
    expect(row.textContent).toContain("1 fixed · 1 broke · 1 same");
    expect(container.textContent).toContain("All runs ›");
  });

  it("reads pass^k as x of n below 5 cases, the same as the runs list and the run page", async () => {
    // 3 of 4 cases pass every trial: n 4 is under 5, so no rate anywhere.
    serve(answers);
    const { container } = render(
      <SuiteRuns
        target="builder"
        name="Builder"
        folder="agents/builder/evals/regression/"
      />,
    );
    const table = await screen.findByRole("table");
    const row = within(table).getAllByRole("row")[1] as HTMLElement;
    const passK = row.querySelectorAll("td")[1] as HTMLElement;
    expect(passK.textContent).toContain("3 of 4");
    expect(passK.textContent).not.toContain("%");
    expect(container.textContent).not.toContain("75%");
  });

  it("gives pass^k a rate from 5 cases", async () => {
    const five = view(
      record("r_five", "2026-12-18T09:00:00.000Z"),
      ["a", "b", "c", "d", "e"].map((id, i) =>
        kase(id, i < 4 ? ["pass", "pass", "pass"] : ["pass", "fail", "pass"]),
      ),
    );
    serve({
      ...answers,
      "/api/evals/runs": { runs: [five.run] },
      "/api/evals/runs/r_five": five,
    });
    render(
      <SuiteRuns
        target="builder"
        name="Builder"
        folder="agents/builder/evals/regression/"
      />,
    );
    const table = await screen.findByRole("table");
    const row = within(table).getAllByRole("row")[1] as HTMLElement;
    expect(
      (row.querySelectorAll("td")[1] as HTMLElement).textContent,
    ).toContain("80%");
  });

  it("keeps the empty state for a target with no runs", async () => {
    serve({ ...answers, "/api/evals/runs": { runs: [] } });
    render(
      <SuiteRuns
        target="scout"
        name="Scout"
        folder="agents/scout/evals/regression/"
      />,
    );
    expect(await screen.findByText("No suite runs yet.")).toBeTruthy();
  });
});

describe("the run detail (check 16)", () => {
  it("shows the head, the meta line and the tiles", async () => {
    open("runs", "r_77aa");
    await screen.findByRole("heading", { name: "Builder · regression suite" });
    expect(
      screen.getByRole("link", { name: "‹ Runs" }).getAttribute("href"),
    ).toBe("/evals/runs");
    const meta = screen.getByTestId("run-meta").textContent ?? "";
    expect(meta).toContain("r_77aa");
    expect(meta).toContain("version 3f9c2e1 (clean)");
    expect(meta).toContain("3 trials per case");
    expect(meta).toContain("started by eval-lead");
    expect(meta).toContain("completed");
    for (const name of ["pass@1", "pass^3", "Against r_41b0", "Cost"]) {
      expect(screen.getByRole("region", { name })).toBeTruthy();
    }
  });

  it("puts a word with every glyph, and a Before column", async () => {
    const { container } = open("runs", "r_77aa");
    const grid = await screen.findByRole("table", { name: /cases by trials/i });
    expect(
      within(grid)
        .getAllByRole("columnheader")
        .map((h) => h.textContent),
    ).toEqual([
      "Case",
      "Trial 1",
      "Trial 2",
      "Trial 3",
      "pass^3",
      "Before (r_41b0)",
    ]);
    const cells = container.querySelectorAll("button.ev-trial");
    expect(cells).toHaveLength(12);
    const texts = [...cells].map((c) => c.textContent);
    expect(texts).toContain("✓ pass");
    expect(texts).toContain("✗ fail");
    expect(texts).toContain("? unknown");
    expect(container.querySelector("button.ev-trial.fail")).toBeTruthy();
    expect(container.querySelector("button.ev-trial.unknown")).toBeTruthy();
    expect(grid.textContent).toContain("fixed (was 1 of 3)");
    expect(grid.textContent).toContain("broke (was 3 of 3)");
  });

  it("opens a cell's checks with the reason, and Open task goes to the task", async () => {
    const calls: Route[] = [];
    open("runs", "r_77aa", (r) => calls.push(r));
    const grid = await screen.findByRole("table", { name: /cases by trials/i });
    const row = within(grid)
      .getByRole("rowheader", { name: /fix-off-by-one/ })
      .closest("tr") as HTMLElement;
    const failing = within(row).getByRole("button", { name: /fail/ });
    expect(failing.getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(failing);
    expect(failing.getAttribute("aria-expanded")).toBe("true");
    const panel = screen.getByRole("region", {
      name: /fix-off-by-one.*trial 2/i,
    });
    expect(panel.textContent).toContain("checks-pass");
    expect(panel.textContent).toContain("pnpm test exited 1");
    fireEvent.click(
      within(panel).getByRole("link", { name: /Open task t_2fail/ }),
    );
    expect(calls.at(-1)).toEqual({ view: "tasks", id: "t_2fail" });
  });

  it("writes an uncalibrated judge's verdict grey with a ~", async () => {
    const judged = view(record("r_77aa", "2026-12-17T09:00:00.000Z"), [
      {
        ...kase("add-slugify", ["pass", "pass", "pass"]),
        trials: [
          trial(1, "pass", {
            grades: [
              {
                dim: "overall",
                verdict: "pass",
                value: null,
                grader: "judge:overall@abc1234",
                reason: "covers the request",
                calibrated: false,
              },
              {
                dim: "sourced",
                verdict: "fail",
                value: null,
                grader: "judge:sourced-claims@def5678",
                reason: "no sources",
                calibrated: true,
              },
            ],
          }),
        ],
      },
    ]);
    serve({ ...answers, "/api/evals/runs/r_77aa": judged });
    const { container } = render(
      <EvalsView
        sub="runs"
        detail="r_77aa"
        query={undefined}
        teams={[dev]}
        names={{}}
        onRoute={() => {}}
      />,
    );
    const cell = await screen.findByRole("button", { name: /pass/ });
    fireEvent.click(cell);
    const uncal = container.querySelector(".ev-grade.uncalibrated");
    expect(uncal?.textContent).toContain("~pass");
    const cal = [...container.querySelectorAll(".ev-grade")].find((g) =>
      g.textContent?.includes("sourced"),
    );
    expect(cal?.classList.contains("uncalibrated")).toBe(false);
    expect(cal?.textContent).not.toContain("~");
  });

  it("shows an error with Try again when the run cannot be read", async () => {
    serve({ ...answers, "/api/evals/runs/r_gone": undefined });
    render(
      <EvalsView
        sub="runs"
        detail="r_gone"
        query={undefined}
        teams={[dev]}
        names={{}}
        onRoute={() => {}}
      />,
    );
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain("Couldn't load evals: no such run.");
    expect(
      within(alert).getByRole("button", { name: "Try again" }),
    ).toBeTruthy();
  });
});

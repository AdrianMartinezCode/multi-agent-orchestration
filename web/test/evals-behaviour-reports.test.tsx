// @vitest-environment jsdom
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { EvalReportView } from "../../src/contract/evals.ts";
import { EvalsView } from "../src/components/EvalsView.tsx";
import { BehaviourReports } from "../src/components/evals/BehaviourReports.tsx";
import { NeedsYou } from "../src/components/NeedsYou.tsx";
import { findingsSource, NO_FINDINGS } from "../src/evals.ts";
import { markSeen, SEEN_KEY, unseenVerdicts } from "../src/evalsSeen.ts";
import { initialState } from "../src/model.ts";

beforeEach(() => localStorage.clear());
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const rep = (o: Partial<EvalReportView> & { id: string }): EvalReportView => ({
  target: "builder",
  tasks: [],
  kind: "bug",
  what: "Skipped the tests",
  expected: null,
  reporter: "human",
  status: "open",
  investigation_task: null,
  verdict: null,
  created_at: "2026-12-20T10:00:00.000Z",
  ...o,
});
const closed = (
  o: Partial<EvalReportView> & { id: string },
  verdict: NonNullable<EvalReportView["verdict"]>["verdict"] = "confirmed",
  severity: "low" | "medium" | "high" | null = "high",
) =>
  rep({
    status: "closed",
    investigation_task: "t_inv00001",
    verdict: {
      verdict,
      severity,
      summary: "It pushed without running pnpm test.",
      closed_at: "2026-12-21T09:30:00.000Z",
    },
    ...o,
  });

const serve = (reports: EvalReportView[]) =>
  vi.stubGlobal("fetch", async (url: string) =>
    String(url).startsWith("/api/evals/reports")
      ? new Response(JSON.stringify({ reports }))
      : new Response(
          JSON.stringify({
            since: null,
            bucket: "week",
            scorecards: [],
            errors: [],
          }),
        ),
  );
const names = (t: string) => (t === "builder" ? "Builder" : t);
const list = (reports: EvalReportView[], props = {}) => {
  serve(reports);
  return render(<BehaviourReports nameOf={names} {...props} />);
};
const rows = (c: HTMLElement) => [...c.querySelectorAll("ul.ev-rep-list > li")];

describe("the seen store", () => {
  it("counts only closed reports the human filed that were not opened", () => {
    const all = [
      closed({ id: "rp_a" }),
      closed({ id: "rp_b", reporter: "system" }),
      closed({ id: "rp_c", reporter: "builder" }),
      rep({ id: "rp_d" }),
      closed({ id: "rp_e" }),
    ];
    expect(unseenVerdicts(all, new Set(["rp_e"])).map((r) => r.id)).toEqual([
      "rp_a",
    ]);
  });

  it("keeps the last 200 ids in localStorage", () => {
    for (let i = 0; i < 205; i++) markSeen(`rp_${i}`);
    const kept = JSON.parse(localStorage.getItem(SEEN_KEY) ?? "[]");
    expect(kept).toHaveLength(200);
    expect(kept[0]).toBe("rp_5");
    expect(kept.at(-1)).toBe("rp_204");
  });
});

describe("Behaviour reports", () => {
  it("shows a row per report with status, target, kind, what, reporter and date", async () => {
    const { container } = list([
      rep({ id: "rp_1", reporter: "reviewer", kind: "bad-decision" }),
      rep({
        id: "rp_2",
        status: "investigating",
        investigation_task: "t_inv00002",
        kind: "regression",
      }),
      closed({ id: "rp_3" }),
    ]);
    await screen.findByText("Behaviour reports");
    const [open, inv, done] = rows(container) as HTMLElement[];
    expect(open?.textContent).toContain("open");
    expect(open?.textContent).toContain("Builder");
    expect(open?.textContent).toContain("bad decision");
    expect(open?.textContent).toContain("Skipped the tests");
    expect(open?.textContent).toContain("by reviewer");
    expect(open?.textContent).toContain("Waits for the weekly review");
    expect(inv?.textContent).toContain("investigating");
    expect(inv?.textContent).toContain("no verdict yet");
    expect(
      within(inv as HTMLElement)
        .getByRole("link", { name: "t_inv00002" })
        .getAttribute("href"),
    ).toBe("/tasks/t_inv00002");
    expect(done?.textContent).toContain("closed");
    expect(done?.textContent).toContain("Confirmed · high");
    expect(done?.textContent).toContain("It pushed without running");
    expect(done?.textContent).toContain("by you");
  });

  it("counts reports, leaving out a zero count", async () => {
    list([
      rep({ id: "rp_1" }),
      rep({ id: "rp_2", status: "investigating" }),
      closed({ id: "rp_3" }),
    ]);
    expect(
      await screen.findByText("3 · 1 investigating · 1 open"),
    ).toBeTruthy();
  });

  it("names every verdict in words", async () => {
    const { container } = list([
      closed({ id: "rp_1" }, "confirmed", "medium"),
      closed({ id: "rp_2" }, "confirmed", "low"),
      closed({ id: "rp_3" }, "not-reproduced", null),
      closed({ id: "rp_4" }, "one-off", null),
      closed({ id: "rp_5" }, "not-an-agent-problem", null),
    ]);
    await screen.findByText("Confirmed · medium");
    const text = container.textContent;
    for (const w of [
      "Confirmed · low",
      "Not reproduced",
      "One-off",
      "Not an agent problem",
    ])
      expect(text).toContain(w);
  });

  it("calls the daily check and the human by name", async () => {
    list([
      rep({ id: "rp_1", reporter: "system" }),
      rep({ id: "rp_2", reporter: "external:claude-code" }),
    ]);
    await screen.findByText(/^by daily check · /);
    expect(screen.getByText(/^by external:claude-code · /)).toBeTruthy();
  });

  it("expands a row in place with the full text and links to its tasks", async () => {
    const { container } = list([
      closed({
        id: "rp_1",
        tasks: ["t_aaa00001", "t_bbb00002"],
        expected: "Run pnpm test first",
        what: "Line one\nLine two",
      }),
      rep({ id: "rp_2", what: "No expected here" }),
    ]);
    await screen.findByText("Behaviour reports");
    const [first, second] = rows(container) as HTMLElement[];
    const button = within(first as HTMLElement).getAllByRole("button")[0];
    expect(button?.getAttribute("aria-expanded")).toBe("false");
    fireEvent.click(button as HTMLElement);
    expect(button?.getAttribute("aria-expanded")).toBe("true");
    const body = (first as HTMLElement).querySelector("dl") as HTMLElement;
    expect(body.textContent).toContain("What happened");
    expect(body.textContent).toContain("Line one\nLine two");
    expect(body.textContent).toContain("Expected");
    expect(body.textContent).toContain("Run pnpm test first");
    expect(
      within(body)
        .getAllByRole("link")
        .map((a) => a.getAttribute("href")),
    ).toEqual(["/tasks/t_aaa00001", "/tasks/t_bbb00002", "/tasks/t_inv00001"]);
    expect(body.textContent).toContain("closed");
    fireEvent.click(
      within(second as HTMLElement).getAllByRole("button")[0] as HTMLElement,
    );
    expect(
      (second as HTMLElement).querySelector("dl")?.textContent,
    ).not.toContain("Expected");
  });

  it("shows text written by agents as plain text", async () => {
    const hostile = "<b>x</b> **x** [a](javascript:alert(1)) t_deadbeef";
    const { container } = list([
      rep({
        id: "rp_1",
        what: hostile,
        expected: hostile,
        reporter: "<i>bot</i>",
        status: "closed",
        verdict: {
          verdict: "confirmed",
          severity: "low",
          summary: hostile,
          closed_at: "2026-12-21T09:30:00.000Z",
        },
      }),
    ]);
    await screen.findByText("Behaviour reports");
    fireEvent.click(
      within(rows(container)[0] as HTMLElement).getAllByRole(
        "button",
      )[0] as HTMLElement,
    );
    expect(
      container.querySelector(
        "b, i, em, .ev-rep-what strong, .ev-rep-body strong, .ev-rep-summary strong, a[href^='javascript']",
      ),
    ).toBe(null);
    expect(container.textContent).toContain(`${hostile}`);
    expect(container.textContent).toContain("by <i>bot</i>");
    // No link is made from the text: only the cited tasks link.
    expect(container.querySelectorAll("a")).toHaveLength(0);
  });

  it("highlights a new verdict on the human's report until it is opened and stays while read", async () => {
    const { container } = list([
      closed({ id: "rp_1" }),
      closed({ id: "rp_2", reporter: "builder" }),
    ]);
    await screen.findByText("Behaviour reports");
    const [mine, theirs] = rows(container) as HTMLElement[];
    expect(within(mine as HTMLElement).getByText("New verdict")).toBeTruthy();
    expect((mine as HTMLElement).classList.contains("new")).toBe(true);
    expect(within(theirs as HTMLElement).queryByText("New verdict")).toBeNull();
    fireEvent.click(
      within(mine as HTMLElement).getAllByRole("button")[0] as HTMLElement,
    );
    expect(JSON.parse(localStorage.getItem(SEEN_KEY) ?? "[]")).toEqual([
      "rp_1",
    ]);
    // It does not jump while the page is read.
    expect((mine as HTMLElement).classList.contains("new")).toBe(true);
  });

  it("does not highlight a verdict that was read before", async () => {
    markSeen("rp_1");
    list([closed({ id: "rp_1" })]);
    await screen.findByText("Behaviour reports");
    expect(screen.queryByText("New verdict")).toBeNull();
  });

  it("shows ten rows, then Show N more", async () => {
    const many = Array.from({ length: 12 }, (_, i) => rep({ id: `rp_${i}` }));
    const { container } = list(many);
    await screen.findByText("Behaviour reports");
    expect(rows(container)).toHaveLength(10);
    fireEvent.click(screen.getByRole("button", { name: "Show 2 more" }));
    expect(rows(container)).toHaveLength(12);
    expect(screen.queryByRole("button", { name: /Show \d+ more/ })).toBeNull();
  });

  it("opens the row it is told to reveal and marks its verdict read", async () => {
    const scroll = vi.fn();
    Element.prototype.scrollIntoView = scroll;
    const { container } = list([closed({ id: "rp_1" }), rep({ id: "rp_2" })], {
      reveal: "rp_1",
    });
    await screen.findByText("Behaviour reports");
    await waitFor(() =>
      expect(
        within(rows(container)[0] as HTMLElement)
          .getAllByRole("button")[0]
          ?.getAttribute("aria-expanded"),
      ).toBe("true"),
    );
    expect(container.querySelector("#report-rp_1")).toBeTruthy();
    await waitFor(() => expect(scroll).toHaveBeenCalled());
    expect(JSON.parse(localStorage.getItem(SEEN_KEY) ?? "[]")).toContain(
      "rp_1",
    );
  });

  it("has an empty state on the general list", async () => {
    list([]);
    expect(await screen.findByText("No behaviour reports yet.")).toBeTruthy();
    expect(
      screen.getByText(/When you, an agent or a session reports something/),
    ).toBeTruthy();
  });

  it("shows no card in a drawer with no reports, and leaves out the target", async () => {
    const { container } = list([], { target: "builder" });
    await waitFor(() => expect(container.textContent).toBe(""));
    cleanup();
    const again = list([rep({ id: "rp_1" })], { target: "builder" });
    await screen.findByText("Behaviour reports");
    expect(rows(again.container)[0]?.textContent).not.toContain("Builder");
  });

  it("says it could not load, and tries again", async () => {
    let fail = true;
    vi.stubGlobal("fetch", async () =>
      fail
        ? new Response(JSON.stringify({ error: "boom" }), { status: 500 })
        : new Response(JSON.stringify({ reports: [rep({ id: "rp_1" })] })),
    );
    render(<BehaviourReports nameOf={names} />);
    expect(
      await screen.findByText("Couldn't load reports: boom."),
    ).toBeTruthy();
    fail = false;
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(await screen.findByText("Skipped the tests")).toBeTruthy();
  });
});

describe("Needs you: verdicts on your reports", () => {
  const view = (
    verdicts: EvalReportView[],
    onOpenReport: (id: string) => void = () => {},
  ) => (
    <NeedsYou
      state={initialState}
      onDecide={() => {}}
      onAnswer={() => {}}
      onAnswerTask={async () => {}}
      onSelect={() => {}}
      onOpenTask={() => {}}
      verdicts={verdicts}
      onOpenReport={onOpenReport}
    />
  );

  it("lists each verdict with its summary and two buttons", () => {
    render(view([closed({ id: "rp_1", kind: "bug" })]));
    expect(screen.getByText("Verdicts on your reports")).toBeTruthy();
    expect(screen.getByText("Confirmed · high")).toBeTruthy();
    expect(screen.getByText(/It pushed without running/)).toBeTruthy();
    expect(screen.getByRole("button", { name: "Open report" })).toBeTruthy();
    expect(screen.getByRole("button", { name: "Mark read" })).toBeTruthy();
    expect(screen.queryByText(/Nothing needs you/)).toBeNull();
  });

  it("Open report marks it read and goes to the row", () => {
    const calls: string[] = [];
    render(view([closed({ id: "rp_1" })], (id) => calls.push(id)));
    fireEvent.click(screen.getByRole("button", { name: "Open report" }));
    expect(calls).toEqual(["rp_1"]);
    expect(JSON.parse(localStorage.getItem(SEEN_KEY) ?? "[]")).toEqual([
      "rp_1",
    ]);
  });

  it("Mark read remembers it", () => {
    render(view([closed({ id: "rp_1" })]));
    fireEvent.click(screen.getByRole("button", { name: "Mark read" }));
    expect(JSON.parse(localStorage.getItem(SEEN_KEY) ?? "[]")).toEqual([
      "rp_1",
    ]);
  });

  it("shows no section with no verdicts", () => {
    render(view([]));
    expect(screen.queryByText("Verdicts on your reports")).toBeNull();
  });
});

describe("Evals › Reports", () => {
  const open = (sub: string | null, reports: EvalReportView[]) => {
    vi.spyOn(findingsSource, "load").mockResolvedValue(NO_FINDINGS);
    serve(reports);
    return render(
      <EvalsView
        sub={sub}
        detail={null}
        query={undefined}
        teams={[]}
        names={{ builder: "Builder" }}
        onRoute={() => {}}
      />,
    );
  };

  it("puts Behaviour reports first and renames the old card", async () => {
    const { container } = open("reports", [rep({ id: "rp_1" })]);
    await screen.findByText("Skipped the tests");
    const heads = [...container.querySelectorAll(".ev-reports-view h3")].map(
      (h) => h.textContent,
    );
    expect(heads).toEqual([
      "Behaviour reports",
      "Reviews and audits",
      "Proposals",
    ]);
    expect(screen.getByText("No reviews yet.")).toBeTruthy();
  });

  it("shows the count of new verdicts on the Reports sub-tab", async () => {
    open("", [closed({ id: "rp_1" }), closed({ id: "rp_2" })]);
    const pill = await screen.findByLabelText("2 new verdicts");
    expect(pill.textContent).toBe("2");
    expect(pill.closest("[role=tab]")?.textContent).toContain("Reports");
  });

  it("shows no count when every verdict was read", async () => {
    markSeen("rp_1");
    open("", [closed({ id: "rp_1" })]);
    await screen.findByRole("tab", { name: "Reports" });
    await waitFor(() =>
      expect(screen.queryByLabelText(/new verdict/)).toBeNull(),
    );
  });
});

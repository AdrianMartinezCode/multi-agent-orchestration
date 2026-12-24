// @vitest-environment jsdom
// The Evals > Labels page over GET /api/evals/labelling: who labels what, what
// needs the human, and the automatic labeller's switch and limits.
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
import type { LabellingItem } from "../../src/features/evals/domain/labelling.ts";
import { EvalsView } from "../src/components/EvalsView.tsx";
import { AgentEvals } from "../src/components/evals/AgentEvals.tsx";
import { type EvalCalibrationRow, rateFrom } from "../src/evals.ts";
import { RefreshContext } from "../src/hooks/useFetched.ts";
import type { Route } from "../src/route.ts";
import type { TeamView } from "../src/wire.ts";

(await import("@testing-library/react")).configure({
  getElementError: (m) => new Error(m ?? ""),
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

/** Today at a local time, so the page shows it as that time in any zone. */
const at = (h: number, m: number) => {
  const d = new Date();
  d.setHours(h, m, 0, 0);
  return d.toISOString();
};

type Judge = LabellingItem["judges"][number];
const judge = (verdict: Judge["verdict"]): Judge => ({
  rubricSha: "abcdef1234567890",
  judgeModel: "groq-oss",
  verdict,
  reason: "It did what was asked.",
  at: at(9, 0),
});

const item = (
  taskId: string,
  o: Partial<LabellingItem> = {},
): LabellingItem => ({
  taskId,
  rubric: "overall",
  rubricSha: "abcdef1234567890",
  agent: "builder",
  state: "needs_human",
  reason: "unsure",
  labelTaskId: null,
  attempts: 0,
  startedAt: null,
  label: null,
  agentVerdict: null,
  rationale: null,
  evidence: [],
  costUsd: null,
  error: null,
  judges: [judge("pass")],
  feedback: null,
  judgedAt: at(9, 0),
  ...o,
});

const failed = (taskId: string, o: Partial<LabellingItem> = {}) =>
  item(taskId, {
    state: "failed",
    reason: null,
    attempts: 2,
    error: "The labeller ran out of budget.",
    labelTaskId: `t_job_${taskId}`,
    ...o,
  });
const working = (taskId: string) =>
  item(taskId, {
    state: "working",
    reason: null,
    attempts: 1,
    startedAt: at(13, 0),
    labelTaskId: `t_job_${taskId}`,
  });
const queued = (taskId: string) =>
  item(taskId, { state: "queued", reason: null });
const labelled = (
  taskId: string,
  by = "eval-labeller",
  verdict: "pass" | "fail" = "fail",
  o: Partial<LabellingItem> = {},
) =>
  item(taskId, {
    state: "labelled",
    reason: null,
    label: { verdict, by, at: at(13, 21), rubricSha: null, model: null },
    agentVerdict: by === "eval-labeller" ? verdict : null,
    costUsd: by === "eval-labeller" ? 0.12 : null,
    ...o,
  });
const many = <T,>(n: number, make: (i: number) => T) =>
  Array.from({ length: n }, (_, i) => make(i));

const evidence: LabellingItem["evidence"] = [
  { kind: "step", taskId: "t_z", step: 12, quote: "ran no tests" },
  { kind: "file", path: "src/a.ts", line: 7, quote: "const a = 1" },
  { kind: "result", quote: "Done, all green" },
];

const calRow = (o: Partial<EvalCalibrationRow> = {}): EvalCalibrationRow => ({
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

type Call = { url: URL; init: RequestInit | undefined };

/** A fake server over `items`; change the returned object to change its answers. */
function serve(
  items: LabellingItem[] = [],
  extra: Record<string, unknown> = {},
) {
  const server = {
    items,
    calls: [] as Call[],
    settings: { enabled: true, maxRunning: 2, dailyUsd: 5, taskUsd: 1 },
    spentUsd: 0.42,
    calibration: [calRow()],
    loadError: "",
    postError: "",
    putError: "",
    posted: () =>
      server.calls.filter(
        (c) =>
          c.url.pathname === "/api/evals/labels" && c.init?.method === "POST",
      ),
    puts: () =>
      server.calls
        .filter((c) => c.init?.method === "PUT")
        .map((c) => JSON.parse(String(c.init?.body))),
  };
  const json = (data: unknown, status = 200) =>
    new Response(JSON.stringify(data), { status });
  vi.stubGlobal(
    "fetch",
    async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(String(input), "http://localhost");
      server.calls.push({ url, init });
      const q = url.searchParams;
      if (url.pathname === "/api/evals/labelling/settings") {
        if (server.putError) return json({ error: server.putError }, 500);
        Object.assign(server.settings, JSON.parse(String(init?.body)));
        return json({ ...server.settings });
      }
      if (url.pathname === "/api/evals/labelling") {
        if (server.loadError) return json({ error: server.loadError }, 500);
        const all = server.items.filter(
          (i) => !q.get("rubric") || i.rubric === q.get("rubric"),
        );
        const counts = {
          queued: 0,
          working: 0,
          labelled: 0,
          needs_human: 0,
          failed: 0,
        };
        for (const i of all) counts[i.state]++;
        const offset = Number(q.get("offset") || 0);
        const limit = Math.min(Number(q.get("limit") || 50), 200);
        return json({
          settings: { ...server.settings },
          today: {
            spentUsd: server.spentUsd,
            capUsd: server.settings.dailyUsd,
          },
          counts,
          items: all
            .filter((i) => !q.get("state") || i.state === q.get("state"))
            .slice(offset, offset + limit),
        });
      }
      if (url.pathname === "/api/evals/labels") {
        return server.postError
          ? json({ error: server.postError }, 500)
          : json({ split: "dev" });
      }
      if (url.pathname === "/api/evals/calibration") {
        return json(server.calibration);
      }
      const hit = extra[url.pathname];
      return hit === undefined ? json({ error: "nope" }, 404) : json(hit);
    },
  );
  return server;
}

const dev: TeamView = {
  id: "dev",
  name: "Software development",
  description: "",
  lead: "builder",
  members: ["builder"],
  workflows: [],
};

const page = (
  query?: Record<string, string>,
  onRoute: (r: Route) => void = () => {},
) => (
  <EvalsView
    sub="labels"
    detail={null}
    query={query}
    teams={[dev]}
    names={{ builder: "Builder" }}
    onRoute={onRoute}
  />
);
const open = (query?: Record<string, string>, onRoute?: (r: Route) => void) =>
  render(page(query, onRoute));

const text = (el: Element | null | undefined) =>
  (el?.textContent ?? "").replace(/\s+/g, " ").trim();
const keys = (c: HTMLElement) =>
  [...c.querySelectorAll<HTMLElement>("[data-key]")].map((e) => e.dataset.key);
const find = (c: HTMLElement, id: string) =>
  c.querySelector<HTMLElement>(`[data-key="${id}:overall"]`);
/** The card or row of a task, once it is on the page. */
const entry = (c: HTMLElement, id: string) =>
  waitFor(() => {
    const el = find(c, id);
    expect(el, `the item ${id}`).toBeTruthy();
    return el as HTMLElement;
  });
const press = (el: HTMLElement, name: string | RegExp) =>
  fireEvent.click(within(el).getByRole("button", { name }));
const link = (el: HTMLElement, name: string) =>
  within(el).getByRole("link", { name });
const headings = () => screen.queryAllByRole("heading", { level: 4 }).map(text);
const region = () =>
  screen.findByRole("region", { name: "Automatic labelling" });
const toggle = () =>
  screen.findByRole("switch", { name: "Automatic labelling" });
const fakeTimers = () =>
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
const wait10s = () =>
  act(async () => {
    vi.advanceTimersByTime(10_000);
  });

const everyState = () => [
  ...many(3, (i) => item(`t_n${i}`)),
  failed("t_f"),
  working("t_w1"),
  working("t_w2"),
  ...many(30, (i) => queued(`t_q${i}`)),
  ...many(412, (i) => labelled(`t_l${i}`)),
];

describe("the sections of the labels page", () => {
  it("lists what needs the human first, under a heading for each state", async () => {
    serve(everyState());
    const { container } = open();
    await waitFor(() =>
      expect(headings()).toEqual([
        "Needs you 3",
        "Failed 1",
        "Working · 2 of 2 at once",
        "Queued 30 · next when a slot frees up",
        "Labelled · latest 5 of 412",
      ]),
    );
    expect(
      screen.getByRole("heading", { level: 3, name: "Labels" }),
    ).toBeTruthy();
    for (const [id, cls] of [
      ["t_n0", "ev-nitem"],
      ["t_f", "ev-nitem"],
      ["t_w1", "ev-lrow"],
      ["t_q0", "ev-lrow"],
      ["t_l0", "ev-lrow"],
    ] as const) {
      const el = await entry(container, id);
      expect(el.matches(`li.${cls}`)).toBe(true);
      expect(el.getAttribute("tabindex")).toBe("0");
    }
  });

  it("shows 5 queued and 5 labelled under All, with links to the rest", async () => {
    serve(everyState());
    const routes: Route[] = [];
    const { container } = open(undefined, (r) => routes.push(r));
    const all = await screen.findByRole("link", { name: "Show all 30 queued" });
    await screen.findByRole("link", { name: "Show all 412 labelled" });
    const count = (p: string) =>
      keys(container).filter((k) => k?.startsWith(p)).length;
    expect(count("t_q")).toBe(5);
    expect(count("t_l")).toBe(5);
    fireEvent.click(all);
    expect(routes.at(-1)).toEqual({
      view: "evals",
      id: "labels",
      query: { state: "queued" },
    });
  });

  it("pages one state by 50", async () => {
    const server = serve(everyState());
    const { container } = open({ state: "labelled" });
    const more = await screen.findByRole("button", {
      name: "Show 50 more · 362 left",
    });
    expect(keys(container)).toHaveLength(50);
    expect(
      server.calls.some(
        (c) =>
          c.url.searchParams.get("state") === "labelled" &&
          c.url.searchParams.get("limit") === "50",
      ),
    ).toBe(true);
    fireEvent.click(more);
    await screen.findByRole("button", { name: "Show 50 more · 312 left" });
    expect(keys(container)).toHaveLength(100);
    expect(new Set(keys(container)).size).toBe(100);
  });

  it("filters by state with links that carry the counts", async () => {
    serve(everyState());
    const routes: Route[] = [];
    open({ state: "queued", rubric: "overall" }, (r) => routes.push(r));
    const nav = await screen.findByRole("navigation", {
      name: "Show items by state",
    });
    const links = () => within(nav).getAllByRole("link");
    await waitFor(() => expect(text(links()[1])).toMatch(/3$/));
    const patterns = [
      /^All( ?\d+)?$/,
      /^Needs you ?3$/,
      /^Failed ?1$/,
      /^Working ?2$/,
      /^Queued ?30$/,
      /^Labelled ?412$/,
    ];
    expect(links()).toHaveLength(patterns.length);
    links().forEach((l, i) => {
      expect(text(l)).toMatch(patterns[i] as RegExp);
    });
    expect(links().map((l) => l.getAttribute("aria-current"))).toEqual([
      null,
      null,
      null,
      null,
      "page",
      null,
    ]);
    fireEvent.click(links()[2] as HTMLElement);
    expect(routes.at(-1)).toEqual({
      view: "evals",
      id: "labels",
      query: { state: "failed", rubric: "overall" },
    });
    fireEvent.click(links()[0] as HTMLElement);
    expect(routes.at(-1)).toEqual({
      view: "evals",
      id: "labels",
      query: { rubric: "overall" },
    });
  });

  it("filters by rubric from the select and the address", async () => {
    serve([item("t_a"), item("t_s", { rubric: "sourced-claims" })]);
    const routes: Route[] = [];
    const { container } = open({ rubric: "sourced-claims" }, (r) =>
      routes.push(r),
    );
    await waitFor(() =>
      expect(keys(container)).toEqual(["t_s:sourced-claims"]),
    );
    const select = screen.getByLabelText("Rubric") as HTMLSelectElement;
    expect(select.value).toBe("sourced-claims");
    expect([...select.options].map((o) => o.value)).toEqual(
      expect.arrayContaining(["all", "overall", "sourced-claims"]),
    );
    fireEvent.change(select, { target: { value: "overall" } });
    expect(routes.at(-1)).toEqual({
      view: "evals",
      id: "labels",
      query: { rubric: "overall" },
    });
  });
});

describe("cards and rows", () => {
  it("names each button and task link after its item", async () => {
    serve([item("t_x"), labelled("t_l"), queued("t_q"), working("t_w")]);
    const { container } = open();
    const card = await entry(container, "t_x");
    const pass = within(card).getByRole("button", {
      name: "Pass t_x (overall)",
    });
    const fail = within(card).getByRole("button", {
      name: "Fail t_x (overall)",
    });
    expect(pass.className).toBe(fail.className);
    expect(pass.classList.contains("primary")).toBe(false);
    expect(within(card).getByRole("button", { name: /^Skip/ })).toBeTruthy();
    expect(link(card, "Judged task t_x").getAttribute("href")).toBe(
      "/tasks/t_x",
    );
    const row = await entry(container, "t_l");
    for (const name of ["Pass t_l (overall)", "Fail t_l (overall)"]) {
      expect(within(row).getByRole("button", { name })).toBeTruthy();
    }
    expect(within(row).queryByRole("button", { name: /^Skip/ })).toBeNull();
    const q = await entry(container, "t_q");
    expect(link(q, "Judged task t_q").getAttribute("href")).toBe("/tasks/t_q");
    const w = await entry(container, "t_w");
    expect(text(w)).toContain("since");
    expect(link(w, "Judged task t_w").getAttribute("href")).toBe("/tasks/t_w");
    expect(link(w, "Live task t_job_t_w").getAttribute("href")).toBe(
      "/tasks/t_job_t_w",
    );
  });

  it("says why an item needs the human, with what each side said", async () => {
    serve([
      item("t_u", {
        labelTaskId: "t_job",
        attempts: 1,
        agentVerdict: "unsure",
        feedback: "good",
      }),
      item("t_h", { reason: "held_out", feedback: "good" }),
      failed("t_f"),
    ]);
    const { container } = open();
    const unsure = await entry(container, "t_u");
    for (const name of ["Agent unsure", "Labeller", "Judge", "Caller"]) {
      expect(within(unsure).getByText(name)).toBeTruthy();
    }
    expect(link(unsure, "Labelling task t_job").getAttribute("href")).toBe(
      "/tasks/t_job",
    );
    const held = await entry(container, "t_h");
    expect(within(held).getByText("Held out")).toBeTruthy();
    expect(text(held)).toContain(
      "Not given to the agent: this item belongs to a held-out run.",
    );
    expect(
      within(held).queryByRole("link", { name: /^Labelling task/ }),
    ).toBeNull();
    const broke = await entry(container, "t_f");
    expect(within(broke).getByText("Failed after 2 tries")).toBeTruthy();
    expect(text(broke)).toContain("The labeller ran out of budget.");
  });

  it("says who labelled each item, what it cost and what the judge said", async () => {
    serve([
      labelled("t_agent", "eval-labeller", "fail", {
        judges: [judge("fail"), judge("pass")],
      }),
      labelled("t_me", "human", "pass", {
        agentVerdict: "fail",
        label: {
          verdict: "pass",
          by: "human",
          at: at(12, 58),
          rubricSha: null,
          model: null,
        },
      }),
      labelled("t_rated", "feedback:amart", "pass", {
        feedback: "good",
        label: {
          verdict: "pass",
          by: "feedback:amart",
          at: at(11, 4),
          rubricSha: null,
          model: null,
        },
      }),
    ]);
    const { container } = open();
    const agent = await entry(container, "t_agent");
    expect(text(agent)).toContain("by eval-labeller · 13:21");
    expect(text(agent)).toContain("✗ fail");
    expect(text(agent)).toContain("$0.12");
    expect(within(agent).getByText("Judge said pass")).toBeTruthy();
    expect(text(agent)).not.toContain("Judge pass");
    const me = await entry(container, "t_me");
    expect(text(me)).toContain(
      "by you · replaced eval-labeller's fail · 12:58",
    );
    expect(text(me)).toContain("✓ pass");
    expect(text(me)).toContain("—");
    const rated = await entry(container, "t_rated");
    expect(text(rated)).toContain("from amart's rating · 11:04");
    expect(text(rated)).toContain("Judge pass · Caller rated good");
    expect(text(rated)).toContain("—");
    expect(text(rated)).not.toContain("Judge said");
  });

  it("calls the owner's own rating theirs", async () => {
    serve([labelled("t_own", "feedback:human", "pass")]);
    const { container } = open();
    const row = await entry(container, "t_own");
    expect(text(row)).toContain("from your rating · 13:21");
  });

  it("links the judged task of every labelled row outside Why", async () => {
    serve([
      labelled("t_agent", "eval-labeller", "fail", {
        evidence,
        labelTaskId: "t_job1",
      }),
      labelled("t_bare", "eval-labeller", "fail", { labelTaskId: "t_job2" }),
      labelled("t_me", "human", "pass"),
      labelled("t_rated", "feedback:amart", "pass"),
    ]);
    const { container } = open();
    for (const id of ["t_agent", "t_bare", "t_me", "t_rated"]) {
      const row = await entry(container, id);
      const judged = link(row, `Judged task ${id}`);
      expect(judged.getAttribute("href")).toBe(`/tasks/${id}`);
      expect(judged.closest("details")).toBeNull();
    }
    const inWhy = link(
      await entry(container, "t_agent"),
      "Labelling task t_job1",
    );
    expect(inWhy.closest("details.ev-why")).toBeTruthy();
    const bare = await entry(container, "t_bare");
    expect(bare.querySelector("details")).toBeNull();
    expect(link(bare, "Labelling task t_job2").getAttribute("href")).toBe(
      "/tasks/t_job2",
    );
  });

  it("keeps the evidence in a closed Why that names verdict and count", async () => {
    serve([
      item("t_card", { evidence }),
      item("t_none"),
      labelled("t_agent", "eval-labeller", "fail", { evidence }),
      labelled("t_one", "eval-labeller", "fail", {
        evidence: evidence.slice(2),
      }),
      labelled("t_over", "human", "pass", { agentVerdict: "fail", evidence }),
      labelled("t_was", "human", "pass", { agentVerdict: "unsure", evidence }),
    ]);
    const { container } = open();
    for (const [id, summary] of [
      ["t_agent", "Why fail · 3 pieces of evidence"],
      ["t_one", "Why fail · 1 piece of evidence"],
      ["t_card", "Why unsure · 3 pieces of evidence"],
      ["t_over", "Why eval-labeller said fail"],
      ["t_was", "Why eval-labeller was unsure"],
    ] as const) {
      const why = (await entry(container, id)).querySelector(
        "details.ev-why",
      ) as HTMLDetailsElement;
      expect(why, id).toBeTruthy();
      expect(why.open).toBe(false);
      const head = text(why.querySelector("summary"));
      expect(head).toContain(summary);
      expect(head).toContain(`, ${id} (overall)`);
    }
    expect((await entry(container, "t_none")).querySelector("details")).toBe(
      null,
    );
    const why = (await entry(container, "t_agent")).querySelector(
      "details",
    ) as HTMLElement;
    expect(
      within(why)
        .getByText("Task t_z ›")
        .closest("a")
        ?.getAttribute("href"),
    ).toMatch(/^\/tasks\/t_z/);
    for (const part of [
      "Step 12 · Task t_z ›",
      "src/a.ts:7",
      "Result",
      "ran no tests",
      "const a = 1",
      "Done, all green",
    ]) {
      expect(text(why)).toContain(part);
    }
  });
});

describe("labelling by hand", () => {
  const two = () => serve([item("t_a"), item("t_b")]);
  const body = (c: Call | undefined) => JSON.parse(String(c?.init?.body));

  it("collapses to Undo, posts after 10 s, and moves focus on", async () => {
    const server = two();
    const { container } = open();
    const a = await entry(container, "t_a");
    fakeTimers();
    press(a, "Fail t_a (overall)");
    expect(text(a)).toContain("✗ fail · Labelled by you · Builder t_a · Undo");
    expect(within(a).getByRole("button", { name: "Undo" })).toBeTruthy();
    expect(document.activeElement).toBe(find(container, "t_b"));
    expect(server.posted()).toHaveLength(0);
    await wait10s();
    expect(server.posted()).toHaveLength(1);
    expect(body(server.posted()[0])).toEqual({
      task_id: "t_a",
      rubric: "overall",
      verdict: "fail",
    });
  });

  it("says that a label replaces the agent's", async () => {
    serve([labelled("t_l")]);
    const { container } = open();
    const row = await entry(container, "t_l");
    press(row, "Pass t_l (overall)");
    expect(text(row)).toContain(
      "Labelled pass by you · replaces eval-labeller's fail · Undo",
    );
  });

  it("undoes a label inside the 10 s without posting it", async () => {
    const server = two();
    const { container } = open();
    const a = await entry(container, "t_a");
    fakeTimers();
    press(a, "Pass t_a (overall)");
    press(a, "Undo");
    expect(
      within(a).getByRole("button", { name: "Pass t_a (overall)" }),
    ).toBeTruthy();
    await wait10s();
    expect(server.posted()).toHaveLength(0);
  });

  it("acts on P, F and S only for the focused item", async () => {
    const server = serve([item("t_a"), item("t_b"), item("t_c")]);
    const { container } = open();
    const c = await entry(container, "t_c");
    const a = await entry(container, "t_a");
    const b = await entry(container, "t_b");
    a.focus();
    fireEvent.keyDown(a, { key: "p" });
    expect(text(a)).toContain("Labelled by you");
    expect(text(b)).not.toContain("Labelled by you");
    b.focus();
    fireEvent.keyDown(b, { key: "f" });
    expect(text(b)).toContain("✗ fail · Labelled by you");
    c.focus();
    fireEvent.keyDown(screen.getByLabelText("Rubric"), { key: "f" });
    expect(text(c)).not.toContain("Labelled by you");
    fireEvent.keyDown(c, { key: "s" });
    expect(find(container, "t_c")).toBeNull();
    expect(server.posted()).toHaveLength(0);
  });

  it("says why a label could not be saved and keeps the item", async () => {
    const server = two();
    server.postError = "disk full";
    const { container } = open();
    const a = await entry(container, "t_a");
    fakeTimers();
    press(a, "Pass t_a (overall)");
    await wait10s();
    vi.useRealTimers();
    expect(text(await within(a).findByRole("alert"))).toMatch(
      /Couldn't save the label: .*disk full.*\. Try Pass or Fail again\./,
    );
    expect(
      within(a).getByRole("button", { name: "Pass t_a (overall)" }),
    ).toBeTruthy();
  });

  describe("a label made less than 10 s before the page goes away", () => {
    const labelFirst = async () => {
      const server = two();
      const { container } = open();
      const a = await entry(container, "t_a");
      fakeTimers();
      press(a, "Fail t_a (overall)");
      expect(server.posted()).toHaveLength(0);
      return { server, a };
    };
    const hide = (state: "hidden" | "visible") => {
      Object.defineProperty(document, "visibilityState", {
        value: state,
        configurable: true,
      });
      document.dispatchEvent(new Event("visibilitychange"));
    };
    const pagehide = () =>
      act(async () => {
        window.dispatchEvent(new Event("pagehide"));
      });

    it("is sent on pagehide, once, with keepalive", async () => {
      const { server } = await labelFirst();
      await pagehide();
      expect(server.posted()).toHaveLength(1);
      expect(server.posted()[0]?.init?.keepalive).toBe(true);
      expect(body(server.posted()[0]).verdict).toBe("fail");
      await wait10s();
      expect(server.posted()).toHaveLength(1);
    });

    it("is sent when the tab is hidden, and a visible tab sends nothing", async () => {
      const { server } = await labelFirst();
      await act(async () => hide("visible"));
      expect(server.posted()).toHaveLength(0);
      await act(async () => hide("hidden"));
      expect(server.posted()).toHaveLength(1);
      expect(server.posted()[0]?.init?.keepalive).toBe(true);
      hide("visible");
    });

    it("is sent when the page is left", async () => {
      const { server } = await labelFirst();
      cleanup();
      expect(server.posted()).toHaveLength(1);
      expect(server.posted()[0]?.init?.keepalive).toBe(true);
    });

    it("is not sent after Undo", async () => {
      const { server, a } = await labelFirst();
      press(a, "Undo");
      await pagehide();
      expect(server.posted()).toHaveLength(0);
    });
  });
});

describe("the automatic labelling bar", () => {
  it("shows today's spend against the cap and the limits", async () => {
    serve([item("t_a")]);
    open();
    const bar = await region();
    expect((await toggle()).getAttribute("aria-checked")).toBe("true");
    expect(text(bar)).toContain("Today $0.42 of $5.00");
    expect(within(bar).getByRole("meter")).toBeTruthy();
    expect(text(bar)).toContain("2 at once · up to $1.00 per item");
    expect(
      within(bar).getByRole("button", { name: "Change limits" }),
    ).toBeTruthy();
    expect(text(bar)).not.toContain("Today's cap is reached.");
  });

  it("asks before turning on, and Cancel or Escape go back to the switch", async () => {
    const server = serve([item("t_a")]);
    server.settings.enabled = false;
    open();
    const sw = await toggle();
    const yes = () =>
      screen.queryByRole("button", { name: "Turn on, up to $5.00 a day" });
    fireEvent.click(sw);
    expect(document.activeElement).toBe(yes());
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(yes()).toBeNull();
    expect(document.activeElement).toBe(sw);
    fireEvent.click(sw);
    fireEvent.keyDown(yes() as HTMLElement, { key: "Escape" });
    expect(yes()).toBeNull();
    expect(document.activeElement).toBe(sw);
    expect(server.puts()).toEqual([]);
    expect(sw.getAttribute("aria-checked")).toBe("false");
    fireEvent.click(sw);
    fireEvent.click(yes() as HTMLElement);
    await waitFor(() => expect(sw.getAttribute("aria-checked")).toBe("true"));
    expect(server.puts()).toEqual([{ enabled: true }]);
  });

  it("turns off at once", async () => {
    const server = serve([item("t_a")]);
    open();
    const sw = await toggle();
    fireEvent.click(sw);
    await waitFor(() => expect(sw.getAttribute("aria-checked")).toBe("false"));
    expect(server.puts()).toEqual([{ enabled: false }]);
  });

  it("saves new limits and shows them", async () => {
    const server = serve([item("t_a")]);
    open();
    const bar = await region();
    fireEvent.click(
      await screen.findByRole("button", { name: "Change limits" }),
    );
    for (const [label, value] of [
      ["At once", "3"],
      ["Per item ($)", "2"],
      ["Per day ($)", "10"],
    ] as const) {
      fireEvent.change(screen.getByLabelText(label), { target: { value } });
    }
    fireEvent.click(screen.getByRole("button", { name: "Save limits" }));
    await waitFor(() =>
      expect(text(bar)).toContain("3 at once · up to $2.00 per item"),
    );
    expect(text(bar)).toContain("Today $0.42 of $10.00");
    expect(server.puts()).toHaveLength(1);
    expect(server.puts()[0]).toMatchObject({
      maxRunning: 3,
      taskUsd: 2,
      dailyUsd: 10,
    });
    expect(document.activeElement).toBe(
      screen.getByRole("button", { name: "Change limits" }),
    );
  });

  it("closes the limits on Escape or Cancel, back to Change limits", async () => {
    const server = serve([item("t_a")]);
    open();
    const change = await screen.findByRole("button", { name: "Change limits" });
    const form = () => screen.queryByRole("form", { name: "Limits" });
    fireEvent.click(change);
    const field = screen.getByLabelText("At once");
    field.focus();
    fireEvent.keyDown(field, { key: "Escape" });
    expect(form()).toBeNull();
    expect(document.activeElement).toBe(change);
    fireEvent.click(change);
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(form()).toBeNull();
    expect(document.activeElement).toBe(change);
    expect(server.puts()).toEqual([]);
  });

  it("says why a setting could not be changed and keeps the switch", async () => {
    const server = serve([item("t_a")]);
    server.putError = "disk full";
    open();
    const sw = await toggle();
    fireEvent.click(sw);
    expect(
      await screen.findByText(/Couldn't change the setting: .*disk full.*\./),
    ).toBeTruthy();
    expect(sw.getAttribute("aria-checked")).toBe("true");
  });

  it("says the queue waits while labelling is off", async () => {
    const server = serve(many(30, (i) => queued(`t_q${i}`)));
    server.settings.enabled = false;
    const { container } = open();
    await waitFor(() =>
      expect(headings()).toContain(
        "Queued 30 · waiting: automatic labelling is off. Turn it on, or label them yourself.",
      ),
    );
    const row = await entry(container, "t_q0");
    expect(within(row).getByText("Waiting")).toBeTruthy();
  });

  it("says when today's cap is reached", async () => {
    const server = serve(many(30, (i) => queued(`t_q${i}`)));
    server.spentUsd = 5;
    open();
    expect(await screen.findByText("Today's cap is reached.")).toBeTruthy();
    await waitFor(() =>
      expect(headings()).toContain(
        "Queued 30 · waiting: today's cap is reached.",
      ),
    );
    expect(text(await region())).toContain("30 queued items wait until");
  });

  it("promises no start at a reached cap while labelling is off", async () => {
    const server = serve([queued("t_q")]);
    server.spentUsd = 5;
    server.settings.enabled = false;
    open();
    expect(await screen.findByText("Today's cap is reached.")).toBeTruthy();
    expect(text(await region())).not.toContain("until tomorrow");
  });
});

describe("the calibration strip", () => {
  const strip = async (o: Partial<EvalCalibrationRow>, expected: string) => {
    const server = serve([item("t_a")]);
    server.calibration = [calRow(o)];
    const { container } = open();
    await waitFor(() =>
      expect(text(container.querySelector(".ev-calibration"))).toContain(
        expected,
      ),
    );
    return container.querySelector(".ev-calibration") as HTMLElement;
  };

  it("counts your labels when the judge is calibrated on them", async () => {
    const el = await strip({}, "31 labels by you");
    expect(el.querySelector(".ev-chip.ok")).toBeTruthy();
    expect(text(el)).not.toContain("by eval-labeller");
  });

  it("counts the agent's labels beside yours when mixed", async () => {
    const el = await strip(
      { basis: "mixed", agentLabels: 6, agentModels: ["opus"] },
      "31 labels by you · 6 by eval-labeller",
    );
    expect(el.querySelector(".ev-chip.ok")).toBeTruthy();
    expect(text(el)).not.toContain("labeller on the judge's model");
  });

  it("never marks a judge ok when only the agent's labels calibrate it", async () => {
    const el = await strip(
      {
        basis: "agent",
        n: 22,
        tpr: 0.9,
        tnr: 0.85,
        humanLabels: 0,
        agentLabels: 22,
        agentModels: ["groq-oss"],
      },
      "0 by you · 22 by eval-labeller",
    );
    expect(el.querySelector(".ev-chip.ok")).toBeNull();
    expect(text(el.querySelector(".ev-chip.plain"))).toBe(
      "calibrated on agent labels · TPR 0.90 · TNR 0.85 · n 22",
    );
    expect(text(el)).toContain("labeller on the judge's model");
  });

  it("keeps the uncalibrated look on a tile calibrated by the agent", async () => {
    serve([], {
      "/api/evals/scorecards": {
        since: null,
        bucket: "week",
        errors: [],
        scorecards: [
          {
            target: "writer",
            profile: "writer",
            dimensions: ["success", "covers-request"],
            total: {
              week: "all",
              tasks: 20,
              canceled: 0,
              success: { ...rateFrom(16, 20), failed: 4 },
              judged: {
                "covers-request": {
                  ...rateFrom(9, 12),
                  rubric: "covers-request",
                  calibrated: true,
                  calibratedBy: "agent",
                },
              },
            },
            weeks: [],
            versions: [],
          },
        ],
      },
    });
    const { container } = render(<AgentEvals target="writer" name="Writer" />);
    await screen.findByText("Covers request");
    const tile = [...container.querySelectorAll(".ev-tile")].find((t) =>
      t.textContent?.includes("Covers request"),
    );
    expect(tile?.classList.contains("uncalibrated")).toBe(true);
    expect(text(tile?.querySelector(".ev-tile-value"))).toMatch(/^~/);
  });
});

describe("empty, failed and refreshed", () => {
  it("says when nothing needs you", async () => {
    serve([labelled("t_l")]);
    open();
    expect(await screen.findByText("Nothing needs you.")).toBeTruthy();
  });

  it("says when there is nothing to label yet", async () => {
    serve([]);
    open();
    expect(await screen.findByText("Nothing to label yet.")).toBeTruthy();
  });

  it("says when the filtered state has no items", async () => {
    serve([labelled("t_l")]);
    open({ state: "failed" });
    expect(await screen.findByText("No failed items.")).toBeTruthy();
  });

  it("says why the labels could not load and tries again", async () => {
    const server = serve([item("t_a")]);
    server.loadError = "boom";
    const { container } = open();
    expect(
      await screen.findByText(/Couldn't load labels: .*boom.*\./),
    ).toBeTruthy();
    server.loadError = "";
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await entry(container, "t_a");
    expect(screen.queryByText(/Couldn't load labels/)).toBeNull();
  });

  it("refreshes in place and announces more items that need you", async () => {
    const server = serve([item("t_a", { evidence }), item("t_b")]);
    const tree = (signal: number) => (
      <RefreshContext.Provider value={signal}>{page()}</RefreshContext.Provider>
    );
    const { container, rerender } = render(tree(0));
    const b = await entry(container, "t_b");
    press(b, "Fail t_b (overall)");
    const a = await entry(container, "t_a");
    fireEvent.click(a.querySelector("summary") as HTMLElement);
    a.focus();
    server.items = [...server.items, item("t_new")];
    rerender(tree(1));
    await entry(container, "t_new");
    await waitFor(() =>
      expect(screen.getAllByRole("status").map(text)).toContain(
        "1 more item needs you.",
      ),
    );
    expect(find(container, "t_a")?.querySelector("details")?.open).toBe(true);
    expect(document.activeElement).toBe(find(container, "t_a"));
    expect(
      within(find(container, "t_b") as HTMLElement).getByRole("button", {
        name: "Undo",
      }),
    ).toBeTruthy();
  });
});

describe("a card whose label was saved after the Undo time", () => {
  const cards = (c: HTMLElement) =>
    [...c.querySelectorAll<HTMLElement>("li.ev-nitem[data-key]")].map(
      (e) => e.dataset.key,
    );
  const stateLinks = () =>
    within(
      screen.getByRole("navigation", { name: "Show items by state" }),
    ).getAllByRole("link");
  const save = async () => {
    await wait10s();
    vi.useRealTimers();
  };
  /** Presses P on the focused card, then lets the label reach the server. */
  const passFocused = async (
    server: ReturnType<typeof serve>,
    card: HTMLElement,
    after: LabellingItem[],
  ) => {
    fakeTimers();
    card.focus();
    fireEvent.keyDown(card, { key: "p" });
    server.items = after;
    await save();
  };

  it("is gone, though its Why was opened, and agrees with the count", async () => {
    const server = serve([item("t_a", { evidence }), item("t_b")]);
    const { container } = open();
    const a = await entry(container, "t_a");
    fireEvent.click(a.querySelector("summary") as HTMLElement);
    await act(() => new Promise<void>((done) => setTimeout(done, 0)));
    fakeTimers();
    press(a, "Pass t_a (overall)");
    server.items = [labelled("t_a", "human", "pass"), item("t_b")];
    await save();
    await waitFor(() => expect(headings()).toContain("Needs you 1"));
    await waitFor(() => expect(cards(container)).toEqual(["t_b:overall"]));
    expect(find(container, "t_a")?.matches("li.ev-lrow.labelled")).toBe(true);
  });

  it("hands its focus to a neighbour when it was the last card", async () => {
    const server = serve([failed("t_a"), failed("t_b")]);
    const { container } = open({ state: "failed" });
    const b = await entry(container, "t_b");
    await passFocused(server, b, [
      failed("t_a"),
      labelled("t_b", "human", "pass"),
    ]);
    await waitFor(() => expect(text(stateLinks()[2])).toMatch(/^Failed ?1$/));
    await waitFor(() => expect(cards(container)).toEqual(["t_a:overall"]));
    await waitFor(() =>
      expect(document.activeElement).toBe(find(container, "t_a")),
    );
  });

  it("hands its focus to the state filter when the list is empty", async () => {
    const server = serve([item("t_a")]);
    const { container } = open({ state: "needs_human" });
    const a = await entry(container, "t_a");
    await passFocused(server, a, [labelled("t_a", "human", "pass")]);
    await waitFor(() =>
      expect(text(stateLinks()[1])).toMatch(/^Needs you ?0$/),
    );
    await waitFor(() => expect(cards(container)).toEqual([]));
    await waitFor(() => expect(stateLinks()).toContain(document.activeElement));
  });
});

describe("the state cell of a row that already has a label", () => {
  const rated = (i: LabellingItem): LabellingItem => ({
    ...i,
    label: {
      verdict: "pass",
      by: "feedback:lead",
      at: at(12, 0),
      rubricSha: null,
      model: null,
    },
  });
  const cell = async (c: HTMLElement, id: string) =>
    text((await entry(c, id)).querySelector(".ev-lrow-state"));

  it("says Working or Queued, as the item's state does", async () => {
    serve([rated(working("t_w")), rated(queued("t_q"))]);
    const { container } = open();
    expect(await cell(container, "t_w")).toBe("Working");
    expect(await cell(container, "t_q")).toBe("Queued");
  });

  it("says Waiting for a queued item while labelling is off", async () => {
    const server = serve([rated(queued("t_q"))]);
    server.settings.enabled = false;
    const { container } = open();
    expect(await cell(container, "t_q")).toBe("Waiting");
  });
});

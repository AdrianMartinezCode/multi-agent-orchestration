// @vitest-environment jsdom
// The Metrics view (redesign step 13): scope and range, summary, chart, failures, budgets, per agent.
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { MetricsView } from "../src/components/MetricsView.tsx";
import { OpenRouteContext } from "../src/hooks/openRoute.ts";
import type {
  MetricsResult,
  MetricsTurnRow,
  ThreadSummary,
} from "../src/wire.ts";

const MB = 1024 ** 2;

const result: MetricsResult = {
  summary: {
    costUsd: 12.4,
    budgetUsd: 20,
    turns: 14,
    agents: 3,
    failedTurns: 1,
    attempts: 20,
    fallbacks: 2,
    tokens: { in: 120_000, cached: 80_000, out: 60_000 },
    durationMs: { p50: 4200, p95: 12_000 },
    peakRssBytes: 512 * MB,
    cpuSeconds: 41,
  },
  rows: [
    {
      key: "builder",
      configured: "claude-opus > gpt-5",
      models: ["claude-opus"],
      costUsd: 8,
      turns: 8,
      agents: 1,
      failedTurns: 0,
      attempts: 8,
      fallbacks: 0,
      tokens: { in: 70_000, cached: 50_000, out: 30_000 },
      durationMs: { p50: 3000, p95: 9000 },
      peakRssBytes: 256 * MB,
      cpuSeconds: 30,
      context: { used: 41_000, window: 1_000_000 },
    },
    {
      key: "reviewer",
      models: ["gpt-5", "claude-sonnet"],
      costUsd: 4,
      turns: 5,
      agents: 1,
      failedTurns: 1,
      attempts: 10,
      fallbacks: 1,
      tokens: { in: 40_000, cached: 30_000, out: 20_000 },
      durationMs: { p50: 5000, p95: 16_000 },
    },
    {
      key: "planner",
      configured: "claude-haiku",
      models: [],
      costUsd: 0.4,
      turns: 1,
      agents: 1,
      failedTurns: 0,
      attempts: 2,
      fallbacks: 1,
      tokens: { in: 10_000, cached: 0, out: 10_000 },
      durationMs: { p50: 1000, p95: 1000 },
    },
  ],
  series: [
    { at: "2026-12-09T10:00:00.000Z", costUsd: 1, turns: 3, failed: 0 },
    { at: "2026-12-09T10:30:00.000Z", costUsd: 3, turns: 5, failed: 0 },
    { at: "2026-12-09T11:00:00.000Z", costUsd: 2, turns: 4, failed: 1 },
    { at: "2026-12-09T11:30:00.000Z", costUsd: 0, turns: 0, failed: 0 },
  ],
  failures: [
    {
      at: "2026-12-09T11:05:00.000Z",
      kind: "delivery",
      agent: "reviewer",
      thread: "t-fail",
      text: "rate limit exceeded",
    },
  ],
  budgets: [
    { task: "t_1", costUsd: 1.2, budgetUsd: 2 },
    { task: "t_2", costUsd: 0.5, budgetUsd: 5 },
  ],
};

const turn = (over: Partial<MetricsTurnRow> = {}): MetricsTurnRow => ({
  message: "m1",
  agent: "reviewer",
  thread: "t-alpha",
  at: "2026-12-09T10:15:00.000Z",
  failed: false,
  model: "gpt-5",
  attempts: 1,
  fallbacks: 0,
  tokens: { in: 1234, cached: 0, out: 77 },
  costUsd: 0.42,
  durationMs: 3300,
  ...over,
});

const turns: MetricsTurnRow[] = [
  turn(),
  turn({
    message: "m2",
    thread: "t-beta",
    failed: true,
    model: "claude-sonnet",
    attempts: 3,
    fallbacks: 0,
    costUsd: undefined,
    durationMs: undefined,
    tokens: undefined,
    error: "provider returned 529 overloaded",
  }),
];

const thread: ThreadSummary = {
  id: "t1",
  root: "human",
  title: "Redesign",
  messages: 2,
  lastAt: "2026-12-09T10:00:09.000Z",
  active: 0,
  activeAgents: [],
  needsYou: 0,
  failed: false,
};

const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), { status });

let calls: string[] = [];
const stubFetch = (
  roll: () => Response = () => json(result),
  rows: () => Response = () => json({ rows: turns }),
) =>
  vi.stubGlobal("fetch", async (path: string) => {
    calls.push(path);
    if (path.startsWith("/api/metrics/turns")) return rows();
    if (path.startsWith("/api/metrics?")) return roll();
    return json({ error: "nope" }, 404);
  });

beforeEach(() => {
  calls = [];
  stubFetch();
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

type Props = Parameters<typeof MetricsView>[0];
const show = (over: Partial<Props> = {}) => {
  const open = vi.fn();
  const props: Props = {
    scope: "all",
    range: "24h",
    threads: [thread],
    agents: ["builder", "reviewer", "planner"],
    ...over,
  };
  render(
    <OpenRouteContext.Provider value={open}>
      <MetricsView {...props} />
    </OpenRouteContext.Provider>,
  );
  return open;
};
const loaded = () => screen.findByRole("table", { name: "Per agent" });

/** The cells of the row for `agent`, by column header. */
const rowOf = (agent: string) => {
  const table = screen.getByRole("table", { name: "Per agent" });
  const [head, ...rows] = Array.from(table.querySelectorAll("tr"));
  const columns = Array.from(head?.querySelectorAll("th") ?? []).map(
    (c) => c.textContent,
  );
  const row = rows.find(
    (r) => r.querySelector("td, th")?.textContent === agent,
  );
  if (!row) throw new Error(`no row for ${agent}`);
  const cells = Array.from(row.querySelectorAll("td, th"));
  return {
    row,
    columns,
    cell: (column: string) => {
      const found = cells[columns.indexOf(column)];
      if (!found) throw new Error(`no ${column} cell`);
      return found;
    },
  };
};

const isChecked = (el: HTMLElement) =>
  el.getAttribute("aria-checked") === "true" ||
  (el as HTMLInputElement).checked;

describe("the controls", () => {
  it("has a Metrics heading, a Scope select and a Range control", async () => {
    show();
    expect(
      screen.getByRole("heading", { level: 2, name: "Metrics" }),
    ).toBeTruthy();
    const select = screen.getByRole("combobox", { name: "Scope" });
    expect(
      within(select)
        .getAllByRole("option")
        .map((o) => o.textContent),
    ).toEqual(["All threads", "Redesign", "builder", "reviewer", "planner"]);
    const group = screen.getByRole("radiogroup", { name: "Range" });
    const radios = within(group).getAllByRole("radio");
    expect(
      radios.map((r) => r.getAttribute("aria-label") ?? r.textContent),
    ).toEqual(expect.arrayContaining(["1h", "24h", "7d", "30d"]));
    await loaded();
  });

  it("shows the current scope and range as selected", async () => {
    show({ scope: "agent:builder", range: "7d" });
    expect(
      (screen.getByRole("combobox", { name: "Scope" }) as HTMLSelectElement)
        .value,
    ).toBe("agent:builder");
    expect(isChecked(screen.getByRole("radio", { name: "7d" }))).toBe(true);
    expect(isChecked(screen.getByRole("radio", { name: "24h" }))).toBe(false);
    await loaded();
  });

  it("opens the same page with the other range when one is chosen", async () => {
    const open = show();
    fireEvent.click(screen.getByRole("radio", { name: "7d" }));
    expect(open).toHaveBeenCalledWith({
      view: "metrics",
      id: null,
      query: { scope: "all", since: "7d" },
    });
    await loaded();
  });

  it("opens the same page with the other scope when one is picked", async () => {
    const open = show({ range: "30d" });
    fireEvent.change(screen.getByRole("combobox", { name: "Scope" }), {
      target: { value: "thread:t1" },
    });
    expect(open).toHaveBeenCalledWith({
      view: "metrics",
      id: null,
      query: { scope: "thread:t1", since: "30d" },
    });
    await loaded();
  });
});

describe("loading", () => {
  it("asks for the roll-up by agent with the range's bucket", async () => {
    show();
    await loaded();
    expect(calls).toEqual([
      "/api/metrics?by=agent&scope=all&since=24h&bucket=30m",
    ]);
  });

  it("asks again for another scope and range", async () => {
    show({ scope: "thread:t1", range: "30d" });
    await loaded();
    expect(calls[0]).toBe(
      "/api/metrics?by=agent&scope=thread%3At1&since=30d&bucket=1d",
    );
  });

  it("shows a busy skeleton while it loads, not a spinner", () => {
    vi.stubGlobal("fetch", () => new Promise<Response>(() => {}));
    show();
    expect(document.querySelector('[aria-busy="true"]')).toBeTruthy();
    expect(screen.queryByRole("table", { name: "Per agent" })).toBeNull();
    expect(screen.queryByRole("progressbar")).toBeNull();
  });

  it("says Could not load metrics with the reason, and Try again fetches again", async () => {
    let fail = true;
    stubFetch(() =>
      fail ? json({ error: "server answered 500" }, 500) : json(result),
    );
    show();
    expect(
      await screen.findByText("Could not load metrics: server answered 500"),
    ).toBeTruthy();
    fail = false;
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await loaded();
    expect(calls.filter((c) => c.startsWith("/api/metrics?"))).toHaveLength(2);
  });
});

describe("the summary", () => {
  const region = async () => {
    await loaded();
    return screen.getByRole("region", { name: "Summary" });
  };

  it("has the seven labelled cells", async () => {
    show();
    const summary = await region();
    for (const label of [
      "Cost",
      "Turns",
      "Failed turns",
      "Fallbacks",
      "Tokens",
      "Turn time",
      "Peak memory",
    ]) {
      expect(within(summary).getByText(label), label).toBeTruthy();
    }
  });

  it("shows the cost of its budget", async () => {
    show();
    expect((await region()).textContent).toContain("$12.40 of $20.00");
  });

  it("shows the cost alone without a budget", async () => {
    stubFetch(() =>
      json({ ...result, summary: { ...result.summary, budgetUsd: undefined } }),
    );
    show();
    const text = (await region()).textContent ?? "";
    expect(text).toContain("$12.40");
    expect(text).not.toContain("of $20.00");
  });

  it("shows the turns with the agents behind them", async () => {
    show();
    const text = (await region()).textContent ?? "";
    expect(text).toContain("14");
    expect(text).toContain("3 agents");
  });

  it("shows the failed turns with their share of the turns", async () => {
    show();
    expect((await region()).textContent).toContain("1 · 7%");
  });

  it("shows the fallbacks against the attempts", async () => {
    show();
    expect((await region()).textContent).toContain("2 of 20 attempts");
  });

  it("shows the tokens in and how much was cached", async () => {
    show();
    const text = (await region()).textContent ?? "";
    expect(text).toContain("120k");
    expect(text).toContain("cached");
  });

  it("shows the median and the 95th percentile of the turn time", async () => {
    show();
    expect((await region()).textContent).toContain("p50 4.2 s · p95 12 s");
  });

  it("shows the peak memory and the CPU time", async () => {
    show();
    const text = (await region()).textContent ?? "";
    expect(text).toContain("512 MB");
    expect(text).toMatch(/41(\.0)? s CPU/);
  });
});

describe("the chart", () => {
  const figure = async () => {
    await loaded();
    return screen.getByRole("figure");
  };

  it("is titled by its bucket", async () => {
    show();
    expect((await figure()).textContent).toContain("Cost per 30 min");
  });

  it("is titled per hour for 7 days and per day for 30 days", async () => {
    show({ range: "7d" });
    expect((await figure()).textContent).toContain("Cost per 1 h");
    cleanup();
    show({ range: "30d" });
    expect((await figure()).textContent).toContain("Cost per 1 day");
  });

  it("is an image with a label that summarises it", async () => {
    show();
    const svg = (await figure()).querySelector("svg");
    expect(svg?.getAttribute("role")).toBe("img");
    expect((svg?.getAttribute("aria-label") ?? "").length).toBeGreaterThan(10);
  });

  it("draws one bar per bucket and marks the windows with a failed turn", async () => {
    show();
    const rects = Array.from((await figure()).querySelectorAll("svg rect"));
    expect(rects).toHaveLength(4);
    expect(rects.map((r) => r.classList.contains("failed"))).toEqual([
      false,
      false,
      true,
      false,
    ]);
  });

  it("explains the red bars in a legend", async () => {
    show();
    await loaded();
    expect(screen.getByText(/red: windows with a failed turn/)).toBeTruthy();
  });

  it("says there are no turns, and draws nothing, for an empty series", async () => {
    stubFetch(() => json({ ...result, series: [] }));
    show();
    await loaded();
    expect(screen.getByText("No turns in this range.")).toBeTruthy();
    expect(document.querySelector('svg[role="img"]')).toBeNull();
  });
});

describe("failures", () => {
  it("lists each failure with its agent, kind and text", async () => {
    show();
    await loaded();
    expect(screen.getByRole("heading", { name: "Failures · 1" })).toBeTruthy();
    const item = screen.getByText("rate limit exceeded").closest("li");
    expect(item?.textContent).toContain("reviewer");
    expect(item?.textContent).toContain("delivery");
  });

  it("counts the failed turns of the summary, not the failures it lists", async () => {
    stubFetch(() =>
      json({ ...result, summary: { ...result.summary, failedTurns: 61 } }),
    );
    show();
    await loaded();
    expect(screen.getByRole("heading", { name: "Failures · 61" })).toBeTruthy();
  });

  it("says there are none", async () => {
    stubFetch(() => json({ ...result, failures: [] }));
    show();
    await loaded();
    expect(screen.getByText("No failures in this range.")).toBeTruthy();
  });
});

describe("budgets", () => {
  it("shows a row per task with a link to it and its spend of its budget", async () => {
    show();
    await loaded();
    expect(screen.getByRole("heading", { name: "Budgets" })).toBeTruthy();
    expect(screen.getByRole("link", { name: "t_1" }).getAttribute("href")).toBe(
      "/tasks/t_1",
    );
    expect(screen.getByRole("link", { name: "t_2" }).getAttribute("href")).toBe(
      "/tasks/t_2",
    );
    expect(screen.getByText("$1.20 of $2.00")).toBeTruthy();
    expect(screen.getByText("$0.50 of $5.00")).toBeTruthy();
  });

  it("says there are none", async () => {
    stubFetch(() => json({ ...result, budgets: [] }));
    show();
    await loaded();
    expect(screen.getByText("No budgets in this range.")).toBeTruthy();
  });
});

describe("per agent", () => {
  it("has the columns", async () => {
    show();
    await loaded();
    expect(rowOf("builder").columns).toEqual([
      "Agent",
      "Model",
      "Turns",
      "Failed",
      "Fallbacks",
      "Tokens",
      "Cost",
      "p95 turn",
      "Context now",
      "Memory · CPU",
    ]);
  });

  it("shows the configured model, a chain exactly as written", async () => {
    show();
    await loaded();
    expect(rowOf("builder").cell("Model").textContent).toBe(
      "claude-opus > gpt-5",
    );
    expect(rowOf("planner").cell("Model").textContent).toBe("claude-haiku");
  });

  it("shows the models that answered when none is configured", async () => {
    show();
    await loaded();
    expect(rowOf("reviewer").cell("Model").textContent).toBe(
      "gpt-5, claude-sonnet",
    );
  });

  it("shows the failed turns and the fallbacks", async () => {
    show();
    await loaded();
    const reviewer = rowOf("reviewer");
    expect(reviewer.cell("Failed").textContent).toBe("1");
    expect(reviewer.cell("Fallbacks").textContent).toBe("1");
    expect(rowOf("builder").cell("Failed").textContent).toBe("0");
  });

  it("shows the context as words, with a decorative bar", async () => {
    show();
    await loaded();
    const cell = rowOf("builder").cell("Context now");
    expect(cell.textContent).toContain("41k of 1M");
    expect(cell.querySelector('[aria-hidden="true"]')).toBeTruthy();
    expect(rowOf("reviewer").cell("Context now").textContent).toContain("—");
  });

  it("shows the memory and CPU of a row", async () => {
    show();
    await loaded();
    expect(rowOf("builder").cell("Memory · CPU").textContent).toContain(
      "256 MB",
    );
  });

  it("offers each agent as a collapsed button and hints at selecting a row", async () => {
    show();
    await loaded();
    expect(
      screen
        .getByRole("button", { name: "reviewer" })
        .getAttribute("aria-expanded"),
    ).toBe("false");
    expect(screen.getByText(/select a row for its turns/i)).toBeTruthy();
    expect(calls.some((c) => c.startsWith("/api/metrics/turns"))).toBe(false);
  });

  it("opens an agent's turns from the range's turns request", async () => {
    show();
    await loaded();
    const button = screen.getByRole("button", { name: "reviewer" });
    fireEvent.click(button);
    expect(button.getAttribute("aria-expanded")).toBe("true");
    await waitFor(() =>
      expect(document.querySelector('a[href="/threads/t-alpha"]')).toBeTruthy(),
    );
    const request = calls.find((c) => c.startsWith("/api/metrics/turns")) ?? "";
    expect(request).toContain("/api/metrics/turns?agent=reviewer");
    expect(request).toContain("since=24h");
    expect(request).not.toContain("thread=");
  });

  it("limits the turns to the scope's thread", async () => {
    show({ scope: "thread:t1" });
    await loaded();
    fireEvent.click(screen.getByRole("button", { name: "reviewer" }));
    await waitFor(() =>
      expect(calls.some((c) => c.startsWith("/api/metrics/turns"))).toBe(true),
    );
    expect(calls.find((c) => c.startsWith("/api/metrics/turns"))).toContain(
      "thread=t1",
    );
  });

  it("shows each turn with its model, tokens, cost and time, and a link to its thread", async () => {
    show();
    await loaded();
    fireEvent.click(screen.getByRole("button", { name: "reviewer" }));
    const link = await waitFor(() => {
      const a = document.querySelector('a[href="/threads/t-alpha"]');
      if (!a) throw new Error("no turn yet");
      return a;
    });
    const text = link.closest("tr, li")?.textContent ?? "";
    expect(text).toContain("gpt-5");
    expect(text).toContain("1.2k");
    expect(text).toContain("$0.42");
    expect(text).toContain("3.3 s");
  });

  it("shows the error text of a failed turn", async () => {
    show();
    await loaded();
    fireEvent.click(screen.getByRole("button", { name: "reviewer" }));
    const error = await screen.findByText(/provider returned 529 overloaded/);
    const row = error.closest("tr, li");
    expect(row?.textContent).toContain("claude-sonnet");
    expect(row?.querySelector('a[href="/threads/t-beta"]')).toBeTruthy();
  });

  it("collapses on a second click", async () => {
    show();
    await loaded();
    const button = screen.getByRole("button", { name: "reviewer" });
    fireEvent.click(button);
    await screen.findByText(/provider returned 529 overloaded/);
    fireEvent.click(button);
    expect(button.getAttribute("aria-expanded")).toBe("false");
    expect(screen.queryByText(/provider returned 529 overloaded/)).toBeNull();
  });

  it("shows a busy skeleton while the turns load", async () => {
    vi.stubGlobal("fetch", (path: string) =>
      path.startsWith("/api/metrics/turns")
        ? new Promise<Response>(() => {})
        : Promise.resolve(json(result)),
    );
    show();
    await loaded();
    fireEvent.click(screen.getByRole("button", { name: "reviewer" }));
    expect(document.querySelector('[aria-busy="true"]')).toBeTruthy();
  });

  it("says Could not load turns with the reason, and Try again fetches them again", async () => {
    let fail = true;
    stubFetch(undefined, () =>
      fail ? json({ error: "disk full" }, 500) : json({ rows: turns }),
    );
    show();
    await loaded();
    fireEvent.click(screen.getByRole("button", { name: "reviewer" }));
    expect(
      await screen.findByText("Could not load turns: disk full"),
    ).toBeTruthy();
    fail = false;
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(
      await screen.findByText(/provider returned 529 overloaded/),
    ).toBeTruthy();
  });
});

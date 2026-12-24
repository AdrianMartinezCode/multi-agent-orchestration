// @vitest-environment jsdom
import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AgentBoard } from "../src/components/AgentBoard.tsx";
import { AgentDetails } from "../src/components/AgentDetails.tsx";
import {
  bytes,
  fullRows,
  liveLine,
  seconds,
  summaryLine,
  tokens,
  usd,
} from "../src/metrics.ts";
import { initialState, liveUse, reducer, type UiState } from "../src/model.ts";
import type {
  AgentCard,
  AgentDetails as Details,
  Envelope,
  LiveEventBody,
  TurnMetrics,
} from "../src/wire.ts";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const claude: TurnMetrics = {
  contextTokens: 19_800,
  contextWindow: 1_000_000,
  inputTokens: 8,
  cachedTokens: 65_280,
  outputTokens: 449,
  costUsd: 0.1486,
  durationMs: 6558,
  peakRssBytes: 300 * 1024 ** 2,
  rssBytes: 120 * 1024 ** 2,
  cpuSeconds: 3.14,
};
const native: TurnMetrics = {
  contextTokens: 150,
  inputTokens: 250,
  cachedTokens: 0,
  outputTokens: 15,
  durationMs: 900,
};

describe("metric formatting (ADR 0053)", () => {
  it("shortens numbers", () => {
    expect([tokens(950), tokens(12_345), tokens(1_000_000)]).toEqual([
      "950",
      "12.3k",
      "1M",
    ]);
    expect([bytes(120 * 1024 ** 2), bytes(1.5 * 1024 ** 3)]).toEqual([
      "120 MB",
      "1.5 GB",
    ]);
    expect([usd(0.1486), usd(0.0012), usd(0)]).toEqual([
      "$0.15",
      "$0.0012",
      "$0.00",
    ]);
    expect([seconds(6558), seconds(125_000)]).toEqual(["6.6 s", "2m 5s"]);
  });

  it("builds the live, summary and full views", () => {
    expect(liveLine(claude)).toBe("19.8k / 1M ctx · 120 MB · 3.1 s CPU");
    expect(liveLine(native)).toBe("150 ctx");
    expect(summaryLine(claude)).toBe(
      "19.8k / 1M ctx · 65.7k tok · $0.15 · 6.6 s",
    );
    expect(summaryLine(native)).toBe("150 ctx · 265 tok · 0.9 s");
    expect(fullRows(native).map(([k]) => k)).toEqual([
      "context",
      "input",
      "cached",
      "output",
      "time",
    ]);
  });

  it("names the model that answered a native turn (ADR 0062)", () => {
    const routed = { ...native, model: "groq-llama" };
    expect(liveLine(routed)).toBe("groq-llama · 150 ctx");
    expect(summaryLine(routed)).toBe(
      "by groq-llama · 150 ctx · 265 tok · 0.9 s",
    );
    expect(fullRows(routed)[0]).toEqual(["model", "groq-llama"]);
  });
});

const msg: Envelope = {
  id: "m1",
  thread: "t1",
  from: "human",
  to: "coder",
  kind: "tell",
  body: "go",
  hops: 0,
  createdAt: "2026-12-01T10:00:00.000Z",
};
const ev = (e: LiveEventBody) => ({
  type: "event" as const,
  event: { ...e, at: "2026-12-01T10:00:01.000Z" },
});
const card: AgentCard = {
  id: "coder",
  state: "idle",
  pending: 0,
  queued: 0,
  canMessage: [],
  reaches: [],
};

describe("live metrics in the model", () => {
  it("follow turn_metrics per message and clear when the turn finishes", () => {
    let s: UiState = { ...initialState, agents: [card] };
    s = reducer(s, ev({ type: "turn_started", agent: "coder", message: msg }));
    s = reducer(
      s,
      ev({
        type: "turn_metrics",
        agent: "coder",
        messageId: "m1",
        metrics: native,
      }),
    );
    s = reducer(
      s,
      ev({
        type: "turn_metrics",
        agent: "coder",
        messageId: "m1",
        metrics: claude,
      }),
    );
    expect(liveUse(s, "coder")).toEqual([
      { messageId: "m1", thread: "t1", metrics: claude },
    ]);
    expect(liveUse(s, "planner")).toEqual([]);
    s = reducer(
      s,
      ev({
        type: "turn_finished",
        agent: "coder",
        messageId: "m1",
        status: "done",
      }),
    );
    expect(liveUse(s, "coder")).toEqual([]);
  });
});

describe("the card", () => {
  const withRuns = (...runs: [string, string, TurnMetrics][]): UiState => {
    let s: UiState = { ...initialState, agents: [card] };
    for (const [id, thread, metrics] of runs) {
      s = reducer(
        s,
        ev({
          type: "turn_started",
          agent: "coder",
          message: { ...msg, id, thread },
        }),
      );
      s = reducer(
        s,
        ev({ type: "turn_metrics", agent: "coder", messageId: id, metrics }),
      );
    }
    return s;
  };

  it("shows a context bar and one line for a running turn", () => {
    render(
      <AgentBoard
        state={withRuns(["m1", "t1", claude])}
        onDetails={() => {}}
        threads={[]}
        onThread={() => {}}
      />,
    );
    const list = screen.getByRole("list", { name: "running turns" });
    expect(
      within(list).getByText("19.8k / 1M ctx · 120 MB · 3.1 s CPU"),
    ).toBeTruthy();
    const meter = within(list).getByLabelText(
      "context used",
    ) as HTMLMeterElement;
    expect(meter.value).toBeCloseTo(0.0198);
  });

  it("labels each line with its thread when two run, and has no bar without a window", () => {
    render(
      <AgentBoard
        state={withRuns(["m1", "t1", claude], ["m2", "t2", native])}
        onDetails={() => {}}
        threads={[]}
        onThread={() => {}}
      />,
    );
    expect(screen.getByText(/^t1: 19.8k/)).toBeTruthy();
    expect(screen.getByText("t2: 150 ctx")).toBeTruthy();
    expect(screen.getAllByLabelText("context used")).toHaveLength(1);
  });

  it("shows nothing when no turn reported metrics", () => {
    render(
      <AgentBoard
        state={{ ...initialState, agents: [card] }}
        onDetails={() => {}}
        threads={[]}
        onThread={() => {}}
      />,
    );
    expect(screen.queryByRole("list", { name: "running turns" })).toBeNull();
  });
});

describe("the details panel", () => {
  const details: Details = {
    id: "coder",
    workflows: [],
    memory: { dir: "data/memory/coder", role: [], projects: [] },
    definition: { error: "x" },
    rules: { facts: [], reaches: [], files: [] },
    sessions: [],
    pending: [],
    live: [{ messageId: "m9", agent: "coder", thread: "t9", metrics: claude }],
    approvals: [],
    instances: [],
    turns: [
      {
        messageId: "m1",
        thread: "t1",
        from: "human",
        trigger: "Run it",
        output: "",
        at: "2026-12-01T10:00:00.000Z",
        steps: [],
        stepCount: 0,
        audit: [],
        metrics: claude,
      },
      {
        messageId: "m0",
        thread: "t1",
        from: "human",
        trigger: "Old turn",
        output: "",
        at: "2026-12-01T09:00:00.000Z",
        steps: [],
        stepCount: 0,
        audit: [],
      },
    ],
  };
  const open = async (live?: Parameters<typeof AgentDetails>[0]["live"]) => {
    vi.stubGlobal("fetch", async () => new Response(JSON.stringify(details)));
    render(
      <AgentDetails
        id="coder"
        tab="activity"
        onClose={() => {}}
        {...(live && { live })}
      />,
    );
    const dialog = await screen.findByRole("dialog", { name: "Agent coder" });
    return (name: string) =>
      within(within(dialog).getByRole("region", { name }));
  };

  it("shows each turn's stored metrics, and nothing for an old turn", async () => {
    const section = await open();
    const loop = section("Loop");
    expect(
      loop.getByText("· 19.8k / 1M ctx · 65.7k tok · $0.15 · 6.6 s", {
        exact: false,
      }),
    ).toBeTruthy();
    const table = loop.getByRole("table", { name: "metrics" });
    expect(within(table).getByText("300 MB")).toBeTruthy();
    expect(loop.getAllByRole("table", { name: "metrics" })).toHaveLength(1);
  });

  it("shows running turns from the server after a reload, and live ones over them", async () => {
    let section = await open();
    expect(section("Running").getByText("t9")).toBeTruthy();
    expect(section("Running").getByText("120 MB (peak 300 MB)")).toBeTruthy();
    cleanup();
    section = await open([{ messageId: "m2", thread: "t2", metrics: native }]);
    expect(section("Running").getByText("t2")).toBeTruthy();
    expect(section("Running").queryByText("t9")).toBeNull();
  });
});

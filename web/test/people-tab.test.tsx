// @vitest-environment jsdom
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { FlowPanel } from "../src/components/FlowPanel.tsx";
import { PeopleTab } from "../src/components/PeopleTab.tsx";
import { ThreadHeader } from "../src/components/ThreadHeader.tsx";
import { initialState, type UiState } from "../src/model.ts";
import type {
  AgentCard,
  InstanceMetrics,
  StoredMessage,
  TeamView,
  ThreadGraph,
  ThreadSummary,
} from "../src/wire.ts";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const card = (id: string, extra: Partial<AgentCard> = {}): AgentCard => ({
  id,
  state: "idle",
  pending: 0,
  queued: 0,
  ...extra,
});

const ui: TeamView = {
  id: "ui",
  name: "UI quality",
  description: "",
  lead: "ui-lead",
  members: ["ui-lead", "ui-designer"],
  workflows: [],
};

const msg = (id: string, from: string, to: string): StoredMessage => ({
  id,
  thread: "t1",
  from,
  to,
  kind: "tell",
  body: id,
  hops: 0,
  createdAt: "2026-12-01T10:00:00.000Z",
  status: "done",
  attempts: 1,
});

const state: UiState = {
  ...initialState,
  teams: [ui],
  agents: [card("ui-lead"), card("ui-designer"), card("builder"), card("ops")],
  rows: [msg("a", "human", "ui-lead"), msg("b", "ui-lead", "ui-designer")].map(
    (message) => ({ type: "message" as const, at: message.createdAt, message }),
  ),
  selected: "t1",
};

const summary: ThreadSummary = {
  id: "t1",
  root: "human",
  title: "Redesign",
  messages: 2,
  lastAt: "2026-12-01T10:00:09.000Z",
  active: 0,
  activeAgents: [],
  needsYou: 0,
  failed: false,
  costUsd: 1.84,
  budgetUsd: 4,
};

const metrics: InstanceMetrics[] = [
  {
    agent: "ui-lead",
    turns: 3,
    measured: 3,
    inputTokens: 1000,
    cachedTokens: 5000,
    outputTokens: 200,
    costUsd: 1.5,
    durationMs: 9000,
  },
  {
    agent: "ui-designer",
    turns: 1,
    measured: 1,
    inputTokens: 10,
    cachedTokens: 0,
    outputTokens: 20,
    costUsd: 0.34,
    durationMs: 1000,
  },
];

const stubApi = (graph: ThreadGraph | null = null) =>
  vi.stubGlobal("fetch", async (path: string) => {
    const json = (data: unknown, status = 200) =>
      new Response(JSON.stringify(data), { status });
    if (path === "/api/threads/t1/metrics") return json(metrics);
    if (path === "/api/threads/t1/graph") {
      return graph ? json(graph) : json({ error: "no thread" }, 404);
    }
    return json({ error: "nope" }, 404);
  });

const people = (onDetails: (id: string) => void = () => {}) =>
  render(
    <PeopleTab
      state={state}
      thread="t1"
      summary={summary}
      onDetails={onDetails}
      onError={() => {}}
    />,
  );

describe("PeopleTab (design step 6)", () => {
  it("lists this thread's agents with their team, state and cost; not the others", async () => {
    stubApi();
    people();
    const list = screen.getByRole("list", { name: "Agents in this thread" });
    const cards = within(list).getAllByRole("button");
    expect(cards.map((c) => c.getAttribute("aria-label"))).toEqual([
      "Open ui-lead's details",
      "Open ui-designer's details",
    ]);
    expect(screen.queryByText("builder")).toBeNull();
    expect(screen.queryByText("ops")).toBeNull();
    expect(screen.getByText("In this thread · 2 agents")).toBeTruthy();
    expect(within(cards[0] as HTMLElement).getByText("lead")).toBeTruthy();
    expect(
      within(cards[0] as HTMLElement).getByText("UI quality"),
    ).toBeTruthy();
    // The cost arrives with the thread's metrics.
    expect(await within(list).findByText("$1.50")).toBeTruthy();
    expect(within(list).getByText("$0.34")).toBeTruthy();
  });

  it("writes the state as a word on every card", async () => {
    stubApi();
    people();
    const list = screen.getByRole("list", { name: "Agents in this thread" });
    expect(within(list).getAllByText("idle")).toHaveLength(2);
    await screen.findByText("$1.50");
  });

  it("opens the agent's details when its card is clicked", async () => {
    stubApi();
    const onDetails = vi.fn();
    people(onDetails);
    fireEvent.click(
      screen.getByRole("button", { name: "Open ui-designer's details" }),
    );
    expect(onDetails).toHaveBeenCalledWith("ui-designer");
    await screen.findByText("$1.50");
  });

  it("shows the thread total: cost of budget with a meter, turns, failed and tokens", async () => {
    stubApi();
    people();
    const total = screen.getByRole("region", { name: "Thread total" });
    expect(within(total).getByText("$1.84 of $4.00")).toBeTruthy();
    expect(await within(total).findByText(/4 turns/)).toBeTruthy();
    expect(within(total).getByText(/0 failed/)).toBeTruthy();
    expect(within(total).getByText(/1k in/)).toBeTruthy();
    expect(within(total).getByText(/5k cached/)).toBeTruthy();
  });

  it("hides 'Open in Metrics' until the Metrics view exists", async () => {
    stubApi();
    people();
    expect(screen.queryByText("Open in Metrics")).toBeNull();
    await screen.findByText("$1.50");
  });

  it("says so when the thread has no agents yet", () => {
    stubApi();
    render(
      <PeopleTab
        state={{ ...state, rows: [] }}
        thread="t1"
        summary={undefined}
        onDetails={() => {}}
        onError={() => {}}
      />,
    );
    expect(screen.getByText("No agents in this thread yet.")).toBeTruthy();
  });
});

describe("FlowPanel tabs (design step 6)", () => {
  const panel = () =>
    render(
      <FlowPanel
        thread="t1"
        state={state}
        summary={summary}
        states={{}}
        side={null}
        onSide={() => {}}
        onDetails={() => {}}
        onError={() => {}}
        onClose={() => {}}
      />,
    );

  it("has People, Flow, Metrics and Timeline, with People selected first", async () => {
    stubApi();
    panel();
    const tabs = screen.getAllByRole("tab");
    expect(tabs.map((t) => t.textContent)).toEqual([
      "People",
      "Flow",
      "Metrics",
      "Timeline",
    ]);
    expect(tabs[0]?.getAttribute("aria-selected")).toBe("true");
    expect(screen.getByText("In this thread · 2 agents")).toBeTruthy();
    await screen.findByText("$1.50");
  });

  it("moves between the tabs with the arrow keys", async () => {
    stubApi();
    panel();
    const [people, flow] = screen.getAllByRole("tab");
    await act(async () =>
      fireEvent.keyDown(people as HTMLElement, { key: "ArrowRight" }),
    );
    expect(flow?.getAttribute("aria-selected")).toBe("true");
    expect(people?.getAttribute("tabindex")).toBe("-1");
  });
});

describe("ThreadHeader (design step 6)", () => {
  it("no longer lists the thread's agents: the People tab does", () => {
    const { container } = render(
      <ThreadHeader
        thread="t1"
        title="Redesign"
        flowOpen={false}
        onFlow={() => {}}
      />,
    );
    expect(container.querySelector("ul.people")).toBeNull();
    expect(screen.queryByRole("list")).toBeNull();
  });
});

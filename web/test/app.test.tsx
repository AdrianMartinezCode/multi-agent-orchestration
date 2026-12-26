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
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "../src/App.tsx";
import type {
  AgentCard,
  Approval,
  LogRow,
  Question,
  TeamView,
  ThreadGraph,
} from "../src/wire.ts";

/** A stand-in EventSource the test drives. */
class FakeSource {
  static last: FakeSource | undefined;
  onopen: (() => void) | null = null;
  onerror: (() => void) | null = null;
  listeners = new Map<string, (m: { data: string }) => void>();
  closed = false;
  constructor(readonly url: string) {
    FakeSource.last = this;
  }
  addEventListener(type: string, fn: (m: { data: string }) => void) {
    this.listeners.set(type, fn);
  }
  close() {
    this.closed = true;
  }
  emit(event: Record<string, unknown>) {
    this.listeners.get(String(event.type))?.({
      data: JSON.stringify({ at: "2026-12-01T10:00:05.000Z", ...event }),
    });
  }
}

const agents: AgentCard[] = [
  {
    id: "planner",
    name: "Planner",
    route: "provider",
    model: "default",
    canMessage: ["coder"],
    reaches: ["coder"],
    state: "idle",
    pending: 0,
    queued: 0,
  },
  {
    id: "coder",
    route: "claude-code",
    canMessage: [],
    reaches: [],
    state: "idle",
    pending: 1,
    queued: 2,
  },
];
const approval: Approval = {
  id: "a1b2c3d4",
  agent: "coder",
  thread: "t1",
  messageId: "m1",
  action: "tool:Bash",
  args: { command: "git status" },
  key: "k",
  rule: "tainted_thread/1",
  status: "pending",
  createdAt: "2026-12-01T10:00:00.000Z",
};
const log: LogRow[] = [
  {
    type: "message",
    at: "2026-12-01T10:00:00.000Z",
    message: {
      id: "m1",
      thread: "t1",
      from: "human",
      to: "planner",
      kind: "tell",
      body: "Plan the work",
      hops: 0,
      createdAt: "2026-12-01T10:00:00.000Z",
      status: "done",
      attempts: 1,
    },
  },
];

let graph: ThreadGraph;
const baseGraph: ThreadGraph = {
  thread: "t1",
  root: "human",
  nodes: [
    { id: "human", kind: "human" },
    { id: "planner", kind: "agent" },
    { id: "coder", kind: "agent" },
  ],
  subconversations: [
    {
      id: "coder~planner",
      a: "coder",
      b: "planner",
      opener: "planner",
      parent: "human",
      count: 2,
      first: "",
      last: "",
    },
  ],
  edges: [
    { from: "human", to: "planner", subconversation: null },
    { from: "planner", to: "coder", subconversation: "coder~planner" },
  ],
  subagents: [],
};
const conversation = [
  {
    id: "m3",
    thread: "t1",
    from: "planner",
    to: "coder",
    kind: "tell",
    body: "Fix **hello.js**",
    hops: 1,
    createdAt: "2026-12-01T10:00:03.000Z",
    status: "done",
    attempts: 1,
  },
  {
    id: "m4",
    thread: "t1",
    from: "coder",
    to: "planner",
    kind: "tell",
    body: "Fixed.",
    hops: 2,
    createdAt: "2026-12-01T10:00:04.000Z",
    status: "queued",
    attempts: 0,
  },
];

let calls: { path: string; init?: RequestInit }[];
let approvals: Approval[];
let questions: Question[];
let extraLog: LogRow[];
let active: number;
let teamList: TeamView[];
let extraThreads: Record<string, unknown>[];
const question: Question = {
  id: "q1a2b3c4",
  agent: "planner",
  thread: "t1",
  messageId: "m1",
  question: "Which **language**?",
  options: ["Python", "Go"],
  multiple: false,
  status: "pending",
  createdAt: "2026-12-01T10:00:00.000Z",
};

beforeEach(() => {
  window.history.replaceState(null, "", "/");
  calls = [];
  graph = baseGraph;
  approvals = [approval];
  questions = [];
  extraLog = [];
  active = 0;
  teamList = [];
  extraThreads = [];
  vi.stubGlobal("EventSource", FakeSource);
  vi.stubGlobal("fetch", async (path: string, init?: RequestInit) => {
    calls.push({ path, ...(init && { init }) });
    const json = (data: unknown, status = 200) =>
      new Response(JSON.stringify(data), { status });
    if (path === "/api/agents") return json(agents);
    if (path === "/api/teams") return json(teamList);
    if (path === "/api/tasks") return json([]);
    if (path.startsWith("/api/log")) return json([...log, ...extraLog]);
    if (path === "/api/approvals") return json(approvals);
    if (path === "/api/questions") return json(questions);
    if (path === "/api/threads/t1/cancel") {
      active = 0;
      return json({ messageIds: ["m1"], stopped: 0 });
    }
    if (path === "/api/threads/t1/metrics") {
      return json([
        {
          agent: "coder",
          turns: 2,
          measured: 1,
          inputTokens: 8,
          cachedTokens: 65_280,
          outputTokens: 449,
          costUsd: 0.1486,
          durationMs: 6558,
          cpuSeconds: 3.1,
          peakRssBytes: 300 * 1024 ** 2,
          last: {
            contextTokens: 19_800,
            contextWindow: 1_000_000,
            inputTokens: 8,
            cachedTokens: 65_280,
            outputTokens: 449,
            durationMs: 6558,
          },
          lastAt: "2026-12-01T10:00:00.000Z",
        },
      ]);
    }
    if (path.startsWith("/api/questions/"))
      return json({ ...question, status: "answered" });
    if (path.startsWith("/api/approvals/"))
      return json({ ...approval, status: "approved" });
    if (path === "/api/messages") return json({ id: "m2", thread: "t1" }, 201);
    if (path === "/api/threads") {
      return json([
        {
          id: "t1",
          root: "human",
          title: "Plan the work",
          messages: 1,
          lastAt: "2026-12-01T10:00:00.000Z",
          active,
          activeAgents: [],
          needsYou: 0,
          failed: false,
        },
        {
          id: "t9",
          root: "source:webhook",
          title: "Build failed",
          messages: 1,
          lastAt: "2026-11-30T10:00:00.000Z",
          active: 0,
          activeAgents: [],
          needsYou: 0,
          failed: false,
        },
        ...extraThreads,
      ]);
    }
    if (path === "/api/threads/t1/graph") return json(graph);
    if (path === "/api/db") return json([{ name: "messages", rows: 1 }]);
    if (path.startsWith("/api/db/messages")) {
      return json({
        table: "messages",
        rows: [{ _rowid: 1, id: "m1", body: "Plan the work" }],
        next: null,
      });
    }
    if (path === "/api/agents/planner") {
      return json({
        id: "planner",
        definition: { error: "bad yaml" },
        rules: { facts: [], reaches: [], files: [] },
        approvals: [],
        live: [],
        sessions: [],
        pending: [],
        turns: [],
        instances: [],
      });
    }
    if (path.startsWith("/api/threads/t1/messages")) return json(conversation);
    if (path.startsWith("/api/threads/t1/subagents")) {
      return json([
        {
          id: "a1",
          messageId: "m1",
          type: "Explore",
          description: "Look around",
          prompt: "Find the bug",
          steps: [
            { kind: "model_call", round: 1, parent: "a1", text: "Searching." },
          ],
          report: "It is in a.ts.",
        },
      ]);
    }
    return json({ error: "nope" }, 404);
  });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const ready = async () => {
  render(<App />);
  await screen.findByText("Plan the work", { selector: ".body p" });
};

/** The details pane opens on People; the subconversation tree is on Flow. */
const openFlow = async () => {
  const tab = await screen.findByRole("tab", { name: "Flow" });
  await act(async () => fireEvent.click(tab));
};

describe("App", () => {
  it("renders the rail, the latest thread and what needs the human (ADR 0060)", async () => {
    await ready();
    // The rail holds the thread list only: the roster is in the Agents view.
    expect(screen.queryByRole("region", { name: "Agents" })).toBeNull();
    // coder has a pending approval in t1: its row says so.
    const list = screen.getByRole("navigation", { name: "Threads" });
    expect(within(list).getByText("Approval")).toBeTruthy();
    expect(
      screen.getByText("t1", { selector: ".thread-title .mono" }),
    ).toBeTruthy();
    // The approval waits in the thread's chat, and in the Needs you drawer.
    const chat = screen.getByRole("log", { name: "Conversation" });
    expect(within(chat).getByText("Bash git status")).toBeTruthy();
    await act(async () =>
      fireEvent.click(screen.getByRole("button", { name: /^\d+ needs? you$/ })),
    );
    const panel = screen.getByRole("region", { name: "Needs you" });
    expect(within(panel).getByText("Bash git status")).toBeTruthy();
  });

  it("says who started a thread when it was not the human (R20)", async () => {
    await ready();
    expect(screen.getByText("from webhook")).toBeTruthy();
  });

  it("says which schedule started a thread, without the prefix", async () => {
    extraThreads = [
      {
        id: "t8",
        root: "schedule:eval-lead.weekly-review",
        title: "Weekly review",
        messages: 1,
        lastAt: "2026-11-29T10:00:00.000Z",
        active: 0,
        activeAgents: [],
        needsYou: 0,
        failed: false,
      },
    ];
    await ready();
    expect(screen.getByText("from eval-lead.weekly-review")).toBeTruthy();
  });

  it("groups a turn's tool calls into one row; an ask keeps it open (ADR 0061)", async () => {
    const tool = (name: string, decision: string, at: string) => ({
      type: "audit",
      at,
      entry: {
        agent: "planner",
        action: `tool:${name}`,
        args: { command: `${name.toLowerCase()} x` },
        decision,
        rule: decision === "ask" ? "risky/1" : "claude_tools/1",
        messageId: "m1",
      },
    });
    extraLog = [
      tool("Read", "allow", "2026-12-01T10:00:02.000Z"),
      tool("Grep", "allow", "2026-12-01T10:00:03.000Z"),
      tool("Bash", "ask", "2026-12-01T10:00:04.000Z"),
    ] as never;
    await ready();
    const group = screen
      .getByText("used 3 tools", { exact: false })
      .closest("details");
    expect(group?.open).toBe(true);
    // The approval itself shows once, as a card; the line only points to it (ADR 0111).
    expect(
      within(group as HTMLElement).queryByText("1 waiting for you"),
    ).toBeNull();
    expect(
      within(group as HTMLElement).getByText(
        "planner asks to run Bash bash x, waiting for your approval",
      ),
    ).toBeTruthy();
    expect(document.querySelectorAll("#approval-a1b2c3d4")).toHaveLength(1);
  });

  it("shows every agent as a card in the Agents view", async () => {
    await ready();
    await act(async () =>
      fireEvent.click(screen.getByRole("link", { name: "Agents" })),
    );
    expect(window.location.pathname).toBe("/agents");
    const card = screen.getByRole("article", { name: "Planner" });
    expect(within(card).getAllByText("coder", { selector: "dd" })).toHaveLength(
      2,
    );
    expect(screen.getByText("2 queued")).toBeTruthy();
    // Its recent threads open the thread.
    const recent = within(card).getByRole("list", {
      name: "planner's recent threads",
    });
    await act(async () =>
      fireEvent.click(
        within(recent).getByRole("button", { name: "Plan the work" }),
      ),
    );
    expect(screen.getByRole("log", { name: "Conversation" })).toBeTruthy();
  });

  it("updates from live events", async () => {
    await ready();
    const source = FakeSource.last as FakeSource;
    act(() => source.onopen?.());
    expect(screen.getByRole("status").textContent).toMatch(/^Live · updated /);
    act(() =>
      source.emit({
        type: "turn_started",
        agent: "planner",
        message: {
          id: "m1",
          thread: "t1",
          from: "human",
          to: "planner",
          kind: "tell",
          body: "",
          hops: 0,
          createdAt: "",
        },
      }),
    );
    expect(screen.getAllByText("thinking").length).toBeGreaterThan(0);
    expect(document.querySelector(".line.thinking")?.textContent).toContain(
      "planner is thinking…",
    );
    act(() =>
      source.emit({
        type: "turn_finished",
        agent: "planner",
        messageId: "m1",
        status: "done",
        output: "All planned.",
      }),
    );
    expect(screen.getByText("All planned.")).toBeTruthy();
    expect(document.querySelector(".line.thinking")).toBeNull();
  });

  it("refetches the tree when a turn finishes, so a new subagent shows (ADR 0052)", async () => {
    await ready();
    await waitFor(() =>
      expect(calls.some((c) => c.path === "/api/threads/t1/graph")).toBe(true),
    );
    await openFlow();
    const before = calls.filter(
      (c) => c.path === "/api/threads/t1/graph",
    ).length;
    graph = {
      ...graph,
      subagents: [{ agent: "planner", type: "Explore", turns: 1, calls: 0 }],
    };
    act(() =>
      FakeSource.last?.emit({
        type: "turn_finished",
        agent: "planner",
        messageId: "m1",
        status: "done",
      }),
    );
    const node = await screen.findByRole("button", {
      name: /planner used subagent Explore/,
    });
    expect(
      calls.filter((c) => c.path === "/api/threads/t1/graph").length,
    ).toBeGreaterThan(before);

    // Choosing it shows its runs in the panel, not the agent's details.
    await act(async () => fireEvent.click(node));
    const runs = await screen.findByRole("region", {
      name: "planner's subagent Explore",
    });
    expect(await within(runs).findByText("Find the bug")).toBeTruthy();
    expect(within(runs).getByText("Searching.")).toBeTruthy();
    expect(within(runs).getByText("It is in a.ts.")).toBeTruthy();
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("approves through the API and drops the request", async () => {
    await ready();
    approvals = [];
    await act(async () => fireEvent.click(screen.getByText("Approve")));
    const decided = calls.find((c) => c.path === "/api/approvals/a1b2c3d4");
    expect(decided?.init?.method).toBe("POST");
    expect(JSON.parse(String(decided?.init?.body))).toEqual({ approve: true });
    expect(
      screen.queryByRole("region", { name: /approval a1b2c3d4/ }),
    ).toBeNull();
  });

  it("rejects with a reason typed in the card, not a browser prompt", async () => {
    await ready();
    approvals = [];
    fireEvent.click(screen.getByRole("button", { name: "Reject…" }));
    fireEvent.change(screen.getByLabelText("Reason for rejecting (optional)"), {
      target: { value: "not now" },
    });
    await act(async () =>
      fireEvent.click(screen.getByRole("button", { name: "Reject" })),
    );
    const decided = calls.find((c) => c.path === "/api/approvals/a1b2c3d4");
    expect(JSON.parse(String(decided?.init?.body))).toEqual({
      approve: false,
      reason: "not now",
    });
  });

  it("shows a question under Needs you, the card waits, and a click answers it (ADR 0055)", async () => {
    questions = [question];
    approvals = [];
    await ready();
    await act(async () =>
      fireEvent.click(screen.getByRole("button", { name: /^\d+ needs? you$/ })),
    );
    const card = screen.getByRole("region", {
      name: "question q1a2b3c4 from planner",
    });
    expect(within(card).getByText("language").tagName).toBe("STRONG");
    expect(screen.getAllByText("needs you").length).toBeGreaterThan(0);
    questions = [];
    await act(async () => fireEvent.click(within(card).getByText("Go")));
    const answered = calls.find((c) => c.path === "/api/questions/q1a2b3c4");
    expect(JSON.parse(String(answered?.init?.body))).toEqual({
      choices: ["Go"],
    });
    expect(
      screen.queryByRole("region", { name: /q1a2b3c4 from planner/ }),
    ).toBeNull();
  });

  it("receives live questions and turn metrics over SSE (regression: unsubscribed types)", async () => {
    approvals = [];
    await ready();
    const message = {
      id: "m9",
      thread: "t1",
      from: "human",
      to: "planner",
      kind: "tell",
      body: "go",
      hops: 0,
      createdAt: "2026-12-01T10:00:00.000Z",
    };
    act(() => {
      FakeSource.last?.emit({
        type: "turn_started",
        agent: "planner",
        message,
      });
      FakeSource.last?.emit({
        type: "turn_metrics",
        agent: "planner",
        messageId: "m9",
        metrics: {
          contextTokens: 1500,
          inputTokens: 1,
          cachedTokens: 0,
          outputTokens: 2,
          durationMs: 5,
        },
      });
      FakeSource.last?.emit({ type: "question_asked", question });
    });
    expect(await screen.findByText("1.5k ctx")).toBeTruthy();
    // In the thread shown, the question waits at the end of the chat.
    expect(
      screen.getByRole("region", { name: "answer q1a2b3c4 from planner" }),
    ).toBeTruthy();
    act(() =>
      FakeSource.last?.emit({
        type: "question_answered",
        question: { ...question, status: "answered" },
      }),
    );
    expect(
      screen.queryByRole("region", { name: /q1a2b3c4 from planner/ }),
    ).toBeNull();
  });

  it("answers a pending question from its row in the chat (ADR 0057)", async () => {
    approvals = [];
    questions = [question];
    extraLog = [
      {
        type: "audit",
        at: "2026-12-01T10:00:02.000Z",
        entry: {
          agent: "planner",
          action: "ask_human",
          args: { question: "Which **language**?", options: ["Python", "Go"] },
          decision: "allow",
          rule: "ask_human_any/0",
          messageId: "m1",
        },
      },
    ];
    await ready();
    const inline = screen.getByRole("region", {
      name: "answer q1a2b3c4 from planner",
    });
    expect(within(inline).getByText("language").tagName).toBe("STRONG");
    questions = [];
    await act(async () =>
      fireEvent.click(within(inline).getByRole("button", { name: "Python" })),
    );
    const answered = calls.find((c) => c.path === "/api/questions/q1a2b3c4");
    expect(JSON.parse(String(answered?.init?.body))).toEqual({
      choices: ["Python"],
    });
    // Answered: the row goes back to plain text, and Needs you is empty.
    expect(
      screen.queryByRole("region", { name: /answer q1a2b3c4/ }),
    ).toBeNull();
    expect(screen.getByText("Python")).toBeTruthy();
  });

  it("shows the thread's metrics per agent in the Metrics tab (ADR 0057, 0108)", async () => {
    await ready();
    expect(screen.queryByRole("button", { name: "Metrics" })).toBeNull();
    const tab = await screen.findByRole("tab", { name: "Metrics" });
    expect(tab.getAttribute("aria-selected")).toBe("false");
    await act(async () => fireEvent.click(tab));
    expect(tab.getAttribute("aria-selected")).toBe("true");
    const panel = await screen.findByRole("region", { name: "metrics of t1" });
    const coder = await within(panel).findByRole("region", {
      name: "coder in t1",
    });
    expect(within(coder).getByText("19.8k / 1M ctx")).toBeTruthy();
    expect(within(coder).getByText("$0.15")).toBeTruthy();
    expect(within(coder).getByText(/2 turns/)).toBeTruthy();
    expect(
      within(panel).getByText(/older turn\(s\) without metrics/),
    ).toBeTruthy();
  });

  it("shows Stop while the thread has queued work, and Stop cancels it (ADR 0058)", async () => {
    await ready();
    expect(screen.queryByRole("button", { name: "Stop" })).toBeNull();
    active = 1;
    cleanup();
    render(<App />);
    const stop = await screen.findByRole("button", { name: "Stop" });
    await act(async () => fireEvent.click(stop));
    const cancelled = calls.find((c) => c.path === "/api/threads/t1/cancel");
    expect(cancelled?.init?.method).toBe("POST");
    await waitFor(() =>
      expect(screen.queryByRole("button", { name: "Stop" })).toBeNull(),
    );
  });

  it("posts to the selected thread", async () => {
    await ready();
    fireEvent.change(screen.getByPlaceholderText("Message planner…"), {
      target: { value: "Next step?" },
    });
    await act(async () => fireEvent.click(screen.getByText("Send")));
    const posted = calls.find((c) => c.path === "/api/messages");
    expect(JSON.parse(String(posted?.init?.body))).toEqual({
      to: "planner",
      body: "Next step?",
      thread: "t1",
    });
  });

  it("draws the thread's tree; an arrow opens that conversation", async () => {
    await ready();
    await openFlow();
    const edge = await screen.findByRole("button", {
      name: "planner → coder, 2 messages",
    });
    expect(
      screen.getByRole("button", { name: "human → planner" }),
    ).toBeTruthy();
    await act(async () => fireEvent.click(edge));
    const panel = await screen.findByRole("region", {
      name: "planner and coder",
    });
    expect(within(panel).getByText("hello.js").tagName).toBe("STRONG");
    expect(within(panel).getByText("Fixed.")).toBeTruthy();
    expect(
      calls.some(
        (c) => c.path === "/api/threads/t1/messages?a=planner&b=coder",
      ),
    ).toBe(true);
  });

  it("writes into a subconversation to the agent the human picks", async () => {
    await ready();
    await openFlow();
    await act(async () =>
      fireEvent.click(
        await screen.findByRole("button", {
          name: "planner → coder, 2 messages",
        }),
      ),
    );
    const panel = await screen.findByRole("region", {
      name: "planner and coder",
    });
    // One message box, and its label names the conversation (ADR 0111).
    expect(screen.getAllByRole("textbox")).toHaveLength(1);
    fireEvent.change(screen.getByLabelText(/^Writing in .+ to$/), {
      target: { value: "coder" },
    });
    expect(panel.querySelector("textarea")).toBeNull();
    const box = screen.getByLabelText(/^message to coder in .+ ↔ .+/);
    fireEvent.change(box, { target: { value: "Also add a test." } });
    await act(async () => {
      fireEvent.keyDown(box, { key: "Enter" });
    });
    const posted = calls.filter((c) => c.path === "/api/messages").at(-1);
    expect(JSON.parse(String(posted?.init?.body))).toEqual({
      to: "coder",
      thread: "t1",
      body: "Also add a test.",
    });
  });

  it("shows messages between agents in the main chat as links to their conversation", async () => {
    log.push({
      type: "message",
      at: "2026-12-01T10:00:03.000Z",
      message: { ...conversation[0], status: "done", attempts: 1 } as never,
    });
    await ready();
    await act(async () =>
      fireEvent.click(
        screen.getByRole("button", { name: "Open planner ↔ coder" }),
      ),
    );
    expect(
      await screen.findByRole("region", { name: "planner and coder" }),
    ).toBeTruthy();
    expect(
      screen.queryByText("hello.js", { selector: ".transcript strong" }),
    ).toBeNull();
    log.pop();
  });

  it("opens an agent's details from the Agents view", async () => {
    await ready();
    await act(async () =>
      fireEvent.click(screen.getByRole("link", { name: "Agents" })),
    );
    const card = screen.getByRole("article", { name: "Planner" });
    await act(async () =>
      fireEvent.click(within(card).getByRole("button", { name: /details/i })),
    );
    const dialog = await screen.findByRole("dialog", { name: "Agent planner" });
    expect(
      await within(dialog).findByText("agent.md does not load: bad yaml"),
    ).toBeTruthy();
  });

  it("splits the list and the conversation by route on phones (design step 5)", async () => {
    vi.stubGlobal("matchMedia", (media: string) => ({
      matches: true,
      media,
      addEventListener: () => {},
      removeEventListener: () => {},
    }));
    window.history.replaceState(null, "", "/threads");
    render(<App />);
    const list = await screen.findByRole("navigation", { name: "Threads" });
    // /threads is the list alone: no conversation, and the address stays.
    expect(screen.queryByRole("log", { name: "Conversation" })).toBeNull();
    expect(window.location.pathname).toBe("/threads");
    await act(async () =>
      fireEvent.click(within(list).getByText("Build failed")),
    );
    // /threads/:id is the conversation alone, with a way back.
    expect(window.location.pathname).toBe("/threads/t9");
    expect(screen.getByRole("log", { name: "Conversation" })).toBeTruthy();
    expect(screen.queryByRole("navigation", { name: "Threads" })).toBeNull();
    await act(async () =>
      fireEvent.click(screen.getByRole("button", { name: "Back to threads" })),
    );
    expect(window.location.pathname).toBe("/threads");
    expect(screen.queryByRole("log", { name: "Conversation" })).toBeNull();
    expect(screen.getByRole("navigation", { name: "Threads" })).toBeTruthy();
  });

  it("pins a banner for an open question, and Answer reaches its card", async () => {
    approvals = [];
    questions = [question];
    await ready();
    const banner = screen.getByRole("region", {
      name: "Waiting for your answer",
    });
    expect(banner.textContent).toContain("planner asks you:");
    await act(async () =>
      fireEvent.click(within(banner).getByRole("button", { name: "Answer" })),
    );
    expect(document.activeElement?.getAttribute("aria-label")).toBe(
      "answer q1a2b3c4 from planner",
    );
  });

  it("opens the details pane on People: only this thread's agents, and no roster in the list", async () => {
    await ready();
    const tabs = screen.getAllByRole("tab").map((t) => t.textContent);
    expect(tabs).toEqual(["People", "Flow", "Metrics", "Timeline"]);
    const people = screen.getByRole("list", { name: "Agents in this thread" });
    // coder exists but took no part in t1; planner did.
    expect(
      within(people)
        .getAllByRole("button")
        .map((b) => b.getAttribute("aria-label")),
    ).toEqual(["Open planner's details"]);
    expect(screen.queryByRole("region", { name: "Agents" })).toBeNull();
    // The header no longer lists them: the People tab does.
    expect(document.querySelector(".thread-head ul.people")).toBeNull();
  });

  it("opens an agent's details from its People card", async () => {
    await ready();
    await act(async () =>
      fireEvent.click(
        screen.getByRole("button", { name: "Open planner's details" }),
      ),
    );
    expect(window.location.pathname).toBe("/agents/planner");
    expect(
      await screen.findByRole("dialog", { name: "Agent planner" }),
    ).toBeTruthy();
  });

  it("shows the thread's cost, messages and state under its title", async () => {
    await ready();
    const facts = document.querySelector(".thread-facts") as HTMLElement;
    expect(facts.textContent).toContain("1 message");
  });

  it("switches to the database tab and back", async () => {
    await ready();
    await act(async () =>
      fireEvent.click(screen.getByRole("link", { name: "Database" })),
    );
    expect(window.location.pathname).toBe("/db");
    const db = await screen.findByRole("region", { name: "Database" });
    expect(
      await within(db).findByText("Plan the work", { selector: "td span" }),
    ).toBeTruthy();
    await act(async () =>
      fireEvent.click(screen.getByRole("link", { name: "Agents" })),
    );
    expect(screen.queryByRole("region", { name: "Database" })).toBeNull();
    expect(screen.getByText("Planner")).toBeTruthy();
  });

  it("renders message bodies as text, never as HTML", async () => {
    log.push({
      type: "turn",
      at: "2026-12-01T10:00:02.000Z",
      turn: {
        agent: "planner",
        messageId: "m1",
        outputText: '<img src=x onerror="alert(1)">',
        toolCalls: [],
      },
    });
    await ready();
    expect(screen.getByText('<img src=x onerror="alert(1)">')).toBeTruthy();
    expect(document.querySelector("img")).toBeNull();
    log.pop();
  });
});

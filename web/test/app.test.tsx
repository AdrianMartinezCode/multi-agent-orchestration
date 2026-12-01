// @vitest-environment jsdom
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { App } from "../src/App.tsx";
import type { AgentCard, Approval, LogRow } from "../src/wire.ts";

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

let calls: { path: string; init?: RequestInit }[];
let approvals: Approval[];

beforeEach(() => {
  calls = [];
  approvals = [approval];
  vi.stubGlobal("EventSource", FakeSource);
  vi.stubGlobal("fetch", async (path: string, init?: RequestInit) => {
    calls.push({ path, ...(init && { init }) });
    const json = (data: unknown, status = 200) =>
      new Response(JSON.stringify(data), { status });
    if (path === "/api/agents") return json(agents);
    if (path.startsWith("/api/log")) return json(log);
    if (path === "/api/approvals") return json(approvals);
    if (path.startsWith("/api/approvals/"))
      return json({ ...approval, status: "approved" });
    if (path === "/api/messages") return json({ id: "m2", thread: "t1" }, 201);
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

describe("App", () => {
  it("renders the board, the needs-you panel and the latest thread from the API", async () => {
    await ready();
    expect(screen.getByText("Planner")).toBeTruthy();
    expect(
      screen.getByText("default · can message: coder · reaches: coder"),
    ).toBeTruthy();
    expect(screen.getByText("2 queued")).toBeTruthy();
    expect(screen.getByText("needs you")).toBeTruthy(); // coder has a pending approval
    const panel = screen.getByRole("region", { name: "Needs you" });
    expect(within(panel).getByText("Bash git status")).toBeTruthy();
    expect(screen.getByText("posting to thread t1")).toBeTruthy();
  });

  it("updates from live events", async () => {
    await ready();
    const source = FakeSource.last as FakeSource;
    act(() => source.onopen?.());
    expect(screen.getByText("live")).toBeTruthy();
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
    expect(screen.getByText("thinking")).toBeTruthy();
    expect(screen.getByText("planner is thinking…")).toBeTruthy();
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
    expect(screen.queryByText("planner is thinking…")).toBeNull();
  });

  it("approves through the API and drops the request", async () => {
    await ready();
    approvals = [];
    await act(async () => fireEvent.click(screen.getByText("Approve")));
    const decided = calls.find((c) => c.path === "/api/approvals/a1b2c3d4");
    expect(decided?.init?.method).toBe("POST");
    expect(JSON.parse(String(decided?.init?.body))).toEqual({ approve: true });
    expect(screen.queryByRole("region", { name: "Needs you" })).toBeNull();
  });

  it("posts to the selected thread", async () => {
    await ready();
    fireEvent.change(screen.getByPlaceholderText(/haiku/), {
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

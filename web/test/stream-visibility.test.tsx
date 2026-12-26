// @vitest-environment jsdom
import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TaskPanel } from "../src/components/TaskPanel.tsx";
import { useLiveEvents } from "../src/events.ts";
import { initialState, reducer } from "../src/model.ts";
import type { TaskDetail } from "../src/tasks.ts";
import type { Envelope, TaskEvent } from "../src/wire.ts";

vi.mock("../src/api.ts", () => ({
  api: { task: vi.fn() },
}));
const { api } = await import("../src/api.ts");

class FakeSource {
  static all: FakeSource[] = [];
  readyState = 0;
  onopen: (() => void) | null = null;
  onerror: (() => void) | null = null;
  listeners = new Map<string, (m: { data: string }) => void>();
  constructor(readonly url: string) {
    FakeSource.all.push(this);
  }
  addEventListener(type: string, fn: (m: { data: string }) => void) {
    this.listeners.set(type, fn);
  }
  close() {
    this.readyState = 2;
  }
  open() {
    this.readyState = 1;
    this.onopen?.();
    this.listeners.get("open")?.({ data: "" });
  }
}
const alive = () => FakeSource.all.filter((s) => s.readyState !== 2);
const own = () => alive().find((s) => s.url === "/api/events");
const taskSource = () => alive().find((s) => s.url.startsWith("/api/tasks/"));
const open = (s: FakeSource | undefined) => {
  if (!s) throw new Error("no open stream");
  act(() => s.open());
};

let hidden = false;
const setHidden = (value: boolean) => {
  hidden = value;
  act(() => {
    document.dispatchEvent(new Event("visibilitychange"));
  });
};

const AT = "2026-12-01T10:00:00.000Z";
const event = (
  seq: number,
  type: string,
  data: Record<string, unknown>,
): TaskEvent =>
  ({ taskId: "t_1", seq, type, data, at: AT }) as unknown as TaskEvent;
const started = event(1, "run.started", { messageId: "m1", agent: "coder" });
const subagent = event(2, "subagent.started", {
  toolUseId: "u1",
  subagent: "explorer",
  description: "look around",
});
const detail = (events: TaskEvent[]): TaskDetail => ({
  task: {
    id: "t_1",
    agent: "architect",
    requestedBy: "human",
    thread: "task:t_1",
    input: "do it",
    state: "working",
    costUsd: 0,
    createdAt: AT,
    updatedAt: AT,
  },
  events,
  children: [],
  chain: [],
});

const noop = () => {};
const onReconnect = vi.fn();
function Page({ panel }: { panel: boolean }) {
  const conn = useLiveEvents(noop, onReconnect);
  return (
    <>
      <output data-testid="conn">{conn}</output>
      {panel && (
        <TaskPanel
          id="t_1"
          teams={[]}
          onTask={noop}
          onThread={noop}
          onError={noop}
          onChanged={noop}
        />
      )}
    </>
  );
}
const conn = () => screen.getByTestId("conn").textContent;
const mount = async (panel: boolean) => {
  render(<Page panel={panel} />);
  await act(async () => {});
};

beforeEach(() => {
  FakeSource.all = [];
  hidden = false;
  vi.stubGlobal("EventSource", FakeSource);
  Object.defineProperty(document, "hidden", {
    configurable: true,
    get: () => hidden,
  });
  Object.defineProperty(document, "visibilityState", {
    configurable: true,
    get: () => (hidden ? "hidden" : "visible"),
  });
  vi.mocked(api.task).mockResolvedValue(detail([started]));
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.resetAllMocks();
  Reflect.deleteProperty(document, "hidden");
  Reflect.deleteProperty(document, "visibilityState");
});

describe("streams and page visibility", () => {
  it("closes every stream while hidden and opens new ones on return", async () => {
    await mount(true);
    expect(alive()).toHaveLength(2);
    setHidden(true);
    expect(alive()).toHaveLength(0);
    setHidden(false);
    expect(alive()).toHaveLength(2);
    expect(FakeSource.all).toHaveLength(4);
  });

  it("is live only when every page stream is open", async () => {
    await mount(true);
    open(own());
    expect(conn()).not.toBe("live");
    open(taskSource());
    expect(conn()).toBe("live");
    setHidden(true);
    expect(conn()).not.toBe("live");
    setHidden(false);
    expect(conn()).not.toBe("live");
    open(own());
    expect(conn()).not.toBe("live");
    open(taskSource());
    expect(conn()).toBe("live");
  });

  it("calls onReconnect once on reopening", async () => {
    await mount(false);
    const first = own();
    open(first);
    expect(onReconnect).not.toHaveBeenCalled();
    setHidden(true);
    setHidden(false);
    expect(own()).not.toBe(first);
    open(own());
    expect(onReconnect).toHaveBeenCalledTimes(1);
  });

  it("opens nothing when hidden at mount, then calls onReconnect on the first open", async () => {
    hidden = true;
    await mount(false);
    expect(alive()).toHaveLength(0);
    expect(conn()).not.toBe("live");
    setHidden(false);
    open(own());
    expect(conn()).toBe("live");
    expect(onReconnect).toHaveBeenCalledTimes(1);
  });

  it("reopens the task stream after the last event seen, refetches, and shows nothing twice", async () => {
    await mount(true);
    const send = (s: FakeSource | undefined) =>
      act(() => {
        s?.listeners.get("task_event")?.({ data: JSON.stringify(subagent) });
      });
    send(taskSource());
    setHidden(true);
    expect(taskSource()).toBeUndefined();
    vi.mocked(api.task).mockClear();
    vi.mocked(api.task).mockResolvedValue(detail([started, subagent]));
    setHidden(false);
    await act(async () => {});
    expect(taskSource()?.url).toBe("/api/tasks/t_1/stream?after=2");
    expect(api.task).toHaveBeenCalledWith("t_1");
    send(taskSource());
    expect(screen.getAllByText("look around")).toHaveLength(1);
  });
});

describe("the reloaded log", () => {
  const message = (id: string): Envelope => ({
    id,
    thread: "t1",
    from: "human",
    to: "planner",
    kind: "tell",
    body: "hi",
    hops: 0,
    createdAt: AT,
  });

  it("drops thinking entries whose message is done, failed or cancelled", () => {
    const statuses = ["done", "failed", "cancelled", "claimed"] as const;
    const thinking = Object.fromEntries(statuses.map((s) => [s, message(s)]));
    const next = reducer(
      { ...initialState, thinking },
      {
        type: "log",
        rows: statuses.map((status) => ({
          type: "message",
          at: AT,
          message: { ...message(status), status, attempts: 1 },
        })),
      },
    );
    expect(Object.keys(next.thinking)).toEqual(["claimed"]);
  });
});

// The whole page over a stubbed fetch and EventSource, with its fixtures.
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import { afterEach, beforeEach, vi } from "vitest";
import { App } from "../src/App.tsx";
import type {
  AgentCard,
  LogRow,
  Question,
  StoredMessage,
  Task,
  TaskEvent,
} from "../src/wire.ts";

export class FakeSource {
  static all: FakeSource[] = [];
  onopen: (() => void) | null = null;
  onerror: (() => void) | null = null;
  private listeners: Record<string, (m: MessageEvent) => void> = {};
  constructor(readonly url: string) {
    FakeSource.all.push(this);
  }
  addEventListener(type: string, listener: (m: MessageEvent) => void) {
    this.listeners[type] = listener;
  }
  emit(type: string, data: unknown) {
    this.listeners[type]?.({ data: JSON.stringify(data) } as MessageEvent);
  }
  close() {}
}

export const AT = "2026-12-01T10:00:00.000Z";
const agent = (id: string, name: string): AgentCard => ({
  id,
  name,
  route: "provider",
  model: "default",
  canMessage: [],
  reaches: [],
  state: "idle",
  pending: 0,
  queued: 0,
});
export const message = (over: Partial<StoredMessage>): LogRow => ({
  type: "message",
  at: over.createdAt ?? AT,
  message: {
    id: "m1",
    thread: "t1",
    from: "human",
    to: "planner",
    kind: "tell",
    body: "Plan the work",
    hops: 0,
    createdAt: AT,
    status: "done",
    attempts: 1,
    ...over,
  },
});
const summary = (id: string, title: string, lastAt: string) => ({
  id,
  root: "human",
  title,
  messages: 1,
  lastAt,
  active: 0,
  activeAgents: [],
  needsYou: 0,
  failed: false,
});
export const task = (over: Partial<Task> = {}): Task => ({
  id: "t_1",
  agent: "planner",
  requestedBy: "human",
  thread: "task:t_1",
  input: "do it",
  state: "working",
  costUsd: 0,
  createdAt: AT,
  updatedAt: AT,
  ...over,
});

export const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), { status });
export const fail = (error: string) => json({ error }, 500);

/** What the stubbed server holds; reset before each test. */
export const world = {
  agents: [] as AgentCard[],
  log: [] as LogRow[],
  questions: [] as Question[],
  tasks: [] as Task[],
  events: [] as TaskEvent[],
  posts: [] as { path: string; body: Record<string, unknown> }[],
  /** A test's own answer for a request; undefined falls through to the defaults. */
  answer: (() => undefined) as (
    path: string,
    method: string,
  ) => Response | Promise<Response> | undefined,
};

const serve = async (path: string, init?: RequestInit) => {
  const method = init?.method ?? "GET";
  if (method === "POST") {
    const body = init?.body ? JSON.parse(String(init.body)) : {};
    world.posts.push({ path, body });
  }
  const own = world.answer(path, method);
  if (own) return own;
  if (path === "/api/messages") return json({ id: "m2", thread: "t1" });
  if (path === "/api/agents") return json(world.agents);
  if (path === "/api/teams") return json([]);
  if (path === "/api/tasks") return json(world.tasks);
  if (path.startsWith("/api/log")) return json(world.log);
  if (path === "/api/approvals") return json([]);
  if (path === "/api/questions") return json(world.questions);
  if (path === "/api/threads") {
    return json([
      summary("t1", "Plan the work", AT),
      summary("t9", "Build failed", "2026-11-30T10:00:00.000Z"),
    ]);
  }
  const graph = /^\/api\/threads\/(t\d)\/graph$/.exec(path);
  if (graph) {
    return json({
      thread: graph[1],
      root: "human",
      nodes: [],
      subconversations: [],
      edges: [],
      subagents: [],
    });
  }
  // Answered, so that a 404 does not put its own error over the one tested.
  if (/^\/api\/threads\/t\d\/(metrics|messages|subagents)/.test(path)) {
    return json([]);
  }
  const one = world.tasks.find((t) => path === `/api/tasks/${t.id}`);
  if (one) {
    return json({ task: one, events: world.events, children: [], chain: [] });
  }
  return json({ error: "nope" }, 404);
};

/** Installs the stubs around each test of the calling file. */
export function stubPage() {
  beforeEach(() => {
    window.history.replaceState(null, "", "/");
    FakeSource.all = [];
    world.agents = [agent("planner", "Planner"), agent("coder", "Coder")];
    world.log = [
      message({}),
      message({
        id: "m9",
        thread: "t9",
        body: "Build failed",
        createdAt: "2026-11-30T10:00:00.000Z",
      }),
    ];
    world.questions = [];
    world.tasks = [];
    world.events = [];
    world.posts = [];
    world.answer = () => undefined;
    vi.stubGlobal("EventSource", FakeSource);
    vi.stubGlobal("fetch", serve);
  });
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });
}

/** Lets pending requests answer and React apply them. */
export const settle = () =>
  act(() => new Promise<void>((r) => setTimeout(r, 20)));
export const click = async (el: HTMLElement) => {
  await act(async () => fireEvent.click(el));
};
export const type = (el: HTMLElement, value: string) =>
  fireEvent.change(el, { target: { value } });
export const enter = async (el: HTMLElement) => {
  await act(async () => fireEvent.keyDown(el, { key: "Enter" }));
};
export const fieldValue = (el: HTMLElement) =>
  (el as HTMLTextAreaElement).value;

/** The page on its latest thread, t1. */
export const ready = async () => {
  render(<App />);
  await screen.findByText("Plan the work", { selector: ".body p" });
  await settle();
};
const threadList = () => screen.getByRole("navigation", { name: "Threads" });
export const openThread = async (title: string) => {
  await click(within(threadList()).getByText(title));
  await settle();
};
export const newThread = async () => {
  await click(
    within(threadList()).getByRole("button", { name: "New thread" }),
  );
  await settle();
};
export const messageBox = () =>
  screen.getByRole("textbox", { name: /^message to / });

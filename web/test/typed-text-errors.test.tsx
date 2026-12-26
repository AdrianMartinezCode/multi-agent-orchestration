// @vitest-environment jsdom
// Typed text is not lost, and a failed action or load says so (UX bugs U1-1,
// U1-2, U1-3, U1-5/U2-3, U1-9, U2-5, U2-6, U3-5).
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
import { ApprovalCard } from "../src/components/ApprovalCard.tsx";
import { Composer } from "../src/components/Composer.tsx";
import { DatabaseTab } from "../src/components/DatabaseTab.tsx";
import { Drawer } from "../src/components/Drawer.tsx";
import { QuestionCard } from "../src/components/QuestionCard.tsx";
import { TaskPanel } from "../src/components/TaskPanel.tsx";
import type { TaskDetail } from "../src/tasks.ts";
import type {
  AgentCard,
  Approval,
  LogRow,
  Question,
  StoredMessage,
  Task,
} from "../src/wire.ts";

class FakeSource {
  onopen: (() => void) | null = null;
  onerror: (() => void) | null = null;
  addEventListener() {}
  close() {}
}

const AT = "2026-12-01T10:00:00.000Z";
const agents: AgentCard[] = [
  {
    id: "planner",
    name: "Planner",
    route: "provider",
    model: "default",
    canMessage: [],
    reaches: [],
    state: "idle",
    pending: 0,
    queued: 0,
  },
];
const message = (over: Partial<StoredMessage>): LogRow => ({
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
const question: Question = {
  id: "q1a2b3c4",
  agent: "planner",
  thread: "t1",
  messageId: "m1",
  question: "Which language?",
  options: ["Python", "Go"],
  multiple: false,
  status: "pending",
  createdAt: AT,
};
const approval: Approval = {
  id: "a1b2c3d4",
  agent: "planner",
  thread: "t1",
  messageId: "m1",
  action: "tool:Bash",
  args: { command: "git status" },
  key: "k",
  rule: "tainted_thread/1",
  status: "pending",
  createdAt: AT,
};
const task = (over: Partial<Task> = {}): Task => ({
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
const detail = (t: Task): TaskDetail => ({
  task: t,
  events: [],
  children: [],
  chain: [],
});

const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), { status });
const fail = (error: string) => json({ error }, 500);
const never = () => new Promise<never>(() => {});

let posts: string[];
let log: LogRow[];
let questions: Question[];
let tasks: Task[];
/** A test's own answer for a request; undefined falls through to the defaults. */
let answer: (
  path: string,
  method: string,
) => Response | Promise<Response> | undefined;

beforeEach(() => {
  window.history.replaceState(null, "", "/");
  posts = [];
  log = [
    message({}),
    message({
      id: "m9",
      thread: "t9",
      body: "Build failed",
      createdAt: "2026-11-30T10:00:00.000Z",
    }),
  ];
  questions = [];
  tasks = [];
  answer = () => undefined;
  vi.stubGlobal("EventSource", FakeSource);
  vi.stubGlobal("fetch", async (path: string, init?: RequestInit) => {
    const method = init?.method ?? "GET";
    if (method === "POST") posts.push(path);
    const own = answer(path, method);
    if (own) return own;
    if (path === "/api/agents") return json(agents);
    if (path === "/api/teams") return json([]);
    if (path === "/api/tasks") return json(tasks);
    if (path.startsWith("/api/log")) return json(log);
    if (path === "/api/approvals") return json([]);
    if (path === "/api/questions") return json(questions);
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
    const one = tasks.find((t) => path === `/api/tasks/${t.id}`);
    if (one) return json(detail(one));
    return json({ error: "nope" }, 404);
  });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

/** Lets pending requests answer and React apply them. */
const settle = () => act(() => new Promise<void>((r) => setTimeout(r, 20)));
const click = async (el: HTMLElement) => {
  await act(async () => fireEvent.click(el));
};
const type = (el: HTMLElement, value: string) =>
  fireEvent.change(el, { target: { value } });
const enter = async (el: HTMLElement) => {
  await act(async () => fireEvent.keyDown(el, { key: "Enter" }));
};
const fieldValue = (el: HTMLElement) => (el as HTMLTextAreaElement).value;
const isDisabled = (el: HTMLElement) => (el as HTMLButtonElement).disabled;

/** The page on its latest thread, t1. */
const ready = async () => {
  render(<App />);
  await screen.findByText("Plan the work", { selector: ".body p" });
  await settle();
};
const openThread = async (title: string) => {
  const list = screen.getByRole("navigation", { name: "Threads" });
  await click(within(list).getByText(title));
  await settle();
};
const messageBox = () => screen.getByRole("textbox", { name: /^message to / });
/** Posting from the thread's message box fails with "post exploded". */
const failAPost = async () => {
  answer = (path, method) =>
    path === "/api/messages" && method === "POST"
      ? fail("post exploded")
      : undefined;
  await ready();
  type(messageBox(), "hello");
  await enter(messageBox());
  await settle();
  expect(screen.getByRole("alert").textContent).toContain("post exploded");
};

describe("a failed action says so", () => {
  it("shows the server's message outside Threads, on a failed task cancel (U1-5, U2-3)", async () => {
    tasks = [task()];
    answer = (path) =>
      path === "/api/tasks/t_1/cancel" ? fail("cancel exploded") : undefined;
    window.history.replaceState(null, "", "/tasks/t_1");
    render(<App />);
    await click(await screen.findByRole("button", { name: "Cancel task" }));
    await settle();
    expect(screen.getByRole("alert").textContent).toContain("cancel exploded");
  });

  it("removes the error on Dismiss (U2-6)", async () => {
    await failAPost();
    const alert = screen.getByRole("alert");
    await click(within(alert).getByRole("button", { name: "Dismiss" }));
    expect(screen.queryByText(/post exploded/)).toBeNull();
  });

  it("drops the error after a change of view (U2-6)", async () => {
    await failAPost();
    await click(screen.getByRole("link", { name: "Tasks" }));
    await settle();
    await click(screen.getByRole("link", { name: "Threads" }));
    await settle();
    expect(screen.queryByText(/post exploded/)).toBeNull();
  });

  it("drops the error after a change of thread (U2-6)", async () => {
    await failAPost();
    await openThread("Build failed");
    expect(screen.queryByText(/post exploded/)).toBeNull();
  });

  it("keeps the typed answer and alerts inside the Needs you drawer when a task reply fails (U1-1)", async () => {
    const waiting = task({ state: "input-required" });
    tasks = [waiting];
    // The card answers only a question it has read, from its state event.
    const asked = {
      seq: 1,
      type: "task.state",
      data: { state: "input-required", question: "Which one?" },
    };
    answer = (path) => {
      if (path === "/api/tasks/t_1/reply") return fail("reply exploded");
      return path === "/api/tasks/t_1"
        ? json({ task: waiting, events: [asked], children: [], chain: [] })
        : undefined;
    };
    await ready();
    await click(screen.getByRole("button", { name: /^\d+ needs? you$/ }));
    const dialog = screen.getByRole("dialog", { name: "Needs you" });
    const box = within(dialog).getByRole("textbox", {
      name: "answer to planner",
    });
    type(box, "use Go");
    await enter(box);
    await settle();
    expect(posts).toContain("/api/tasks/t_1/reply");
    expect(fieldValue(box)).toBe("use Go");
    expect(within(dialog).getByRole("alert").textContent).toContain(
      "reply exploded",
    );
  });
});

describe("typed text is kept", () => {
  it("keeps each thread's own draft across a change of thread (U1-2)", async () => {
    await ready();
    type(messageBox(), "draft for one");
    await openThread("Build failed");
    expect(fieldValue(messageBox())).toBe("");
    type(messageBox(), "draft for nine");
    await openThread("Plan the work");
    expect(fieldValue(messageBox())).toBe("draft for one");
    await openThread("Build failed");
    expect(fieldValue(messageBox())).toBe("draft for nine");
  });

  it("keeps a half-typed Other answer across a change of thread (U1-2)", async () => {
    questions = [question];
    await ready();
    await click(screen.getByRole("button", { name: "Other…" }));
    type(screen.getByRole("textbox", { name: "your answer" }), "Rust, beca");
    await openThread("Build failed");
    await openThread("Plan the work");
    const box = screen.queryByRole("textbox", { name: "your answer" });
    expect(box && fieldValue(box)).toBe("Rust, beca");
  });

  it("keeps what was typed while a send was pending, and clears the sent part (U1-2)", async () => {
    let resolve = () => {};
    const onSend = vi.fn(
      () =>
        new Promise<void>((r) => {
          resolve = r;
        }),
    );
    render(<Composer onSend={onSend} />);
    const box = screen.getByRole("textbox", { name: "message" });
    type(box, "first");
    await enter(box);
    type(box, `${fieldValue(box)} second`);
    await act(async () => resolve());
    expect(fieldValue(box).trim()).toBe("second");
  });
});

describe("a button waits for its post", () => {
  it("disables the failure card's Retry and sends once (U1-3)", async () => {
    log = [
      message({}),
      message({
        id: "m5",
        body: "Write a spec",
        status: "failed",
        attempts: 3,
        lastError: "max attempts reached",
        createdAt: "2026-12-01T10:00:01.000Z",
      }),
    ];
    answer = (path, method) =>
      path === "/api/messages" && method === "POST" ? never() : undefined;
    await ready();
    const retry = screen.getByRole("button", { name: "Retry" });
    await click(retry);
    expect(isDisabled(retry)).toBe(true);
    await click(retry);
    expect(posts.filter((p) => p === "/api/messages")).toHaveLength(1);
  });

  it("disables Approve while the decision is pending (U1-3)", async () => {
    const onDecide = vi.fn(never);
    render(<ApprovalCard approval={approval} onDecide={onDecide} />);
    const approve = screen.getByRole("button", { name: "Approve" });
    await click(approve);
    expect(isDisabled(approve)).toBe(true);
    await click(approve);
    expect(onDecide).toHaveBeenCalledOnce();
  });

  it("disables a question's option while the answer is pending (U1-3)", async () => {
    const onAnswer = vi.fn(never);
    render(<QuestionCard question={question} onAnswer={onAnswer} />);
    const option = screen.getByRole("button", { name: "Python" });
    await click(option);
    expect(isDisabled(option)).toBe(true);
    await click(option);
    expect(onAnswer).toHaveBeenCalledOnce();
  });
});

describe("Escape in the reject reason", () => {
  it("cancels the rejection and leaves the drawer open (U1-9)", async () => {
    const onClose = vi.fn();
    render(
      <Drawer title="Needs you" onClose={onClose}>
        <ApprovalCard approval={approval} onDecide={vi.fn()} />
      </Drawer>,
    );
    await click(screen.getByRole("button", { name: "Reject…" }));
    const reason = screen.getByRole("textbox", {
      name: /Reason for rejecting/,
    });
    await act(async () => fireEvent.keyDown(reason, { key: "Escape" }));
    expect(
      screen.queryByRole("textbox", { name: /Reason for rejecting/ }),
    ).toBeNull();
    expect(onClose).not.toHaveBeenCalled();
  });
});

describe("a load that has not answered or has failed", () => {
  // `onError` goes away with the fix: a spread type-checks with and without it.
  const show = () =>
    render(
      <DatabaseTab {...{ onError: vi.fn() }} table="audit" onTable={vi.fn()} />,
    );

  it("shows the error in the database tab when a table cannot be read (U3-5)", async () => {
    answer = (path) =>
      path.startsWith("/api/db/audit") ? fail("table exploded") : undefined;
    show();
    await settle();
    expect(screen.getByRole("alert").textContent).toContain("table exploded");
  });

  it("says Loading, not No rows, while a table is pending (U3-5)", async () => {
    answer = (path) => (path.startsWith("/api/db/audit") ? never() : undefined);
    show();
    await settle();
    expect(screen.queryByText("No rows.")).toBeNull();
    expect(screen.getByText("Loading…")).toBeTruthy();
  });

  it("shows the error instead of Loading when a task cannot be read (U2-5)", async () => {
    answer = (path) =>
      path === "/api/tasks/t_1" ? fail("task exploded") : undefined;
    render(
      <TaskPanel
        id="t_1"
        teams={[]}
        onTask={vi.fn()}
        onThread={vi.fn()}
        onError={vi.fn()}
        onChanged={vi.fn()}
      />,
    );
    await settle();
    expect(screen.queryByText("Loading…")).toBeNull();
    expect(screen.getByText(/task exploded/)).toBeTruthy();
  });
});

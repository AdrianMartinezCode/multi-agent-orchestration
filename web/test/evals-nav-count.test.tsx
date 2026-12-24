// @vitest-environment jsdom
// The nav's "N to label" comes from the light count endpoint (ADR 0171): fetched
// when the page loads and after each label, not when the view changes; the App
// never fetches the queue itself, only the open queue view does.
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
import type { EvalLabelQueueItem } from "../src/evals.ts";

class FakeSource {
  onopen: (() => void) | null = null;
  onerror: (() => void) | null = null;
  constructor(readonly url: string) {}
  addEventListener() {}
  close() {}
}

const item = (taskId: string): EvalLabelQueueItem => ({
  taskId,
  agent: "builder",
  rubric: "overall",
  rubricSha: "abcdef1234567890",
  judgeModel: "groq-oss",
  verdict: "pass",
  reason: "It did what was asked.",
  feedback: null,
  disagrees: false,
  at: "2026-12-18T10:00:00.000Z",
});

/** Calls the fake server got for the count and for the queue, since the test began. */
const calls = { count: 0, queue: 0 };

/** A server whose queue shrinks when a label is posted. */
function serve() {
  const queue = [item("t_1"), item("t_2"), item("t_3")];
  const posted: string[] = [];
  vi.stubGlobal(
    "fetch",
    async (input: RequestInfo | URL, init?: RequestInit) => {
      const path = String(input).split("?")[0] as string;
      const json = (data: unknown, status = 200) =>
        new Response(JSON.stringify(data), { status });
      if (path === "/api/evals/labels/count") {
        calls.count++;
        return json({ total: queue.length });
      }
      if (path === "/api/evals/labels/queue") {
        calls.queue++;
        return json([...queue]);
      }
      if (path === "/api/evals/labels") {
        const id = JSON.parse(String(init?.body)).task_id as string;
        posted.push(id);
        queue.splice(
          queue.findIndex((q) => q.taskId === id),
          1,
        );
        return json({ split: "dev" });
      }
      if (path === "/api/evals/calibration") return json([]);
      if (
        [
          "/api/agents",
          "/api/teams",
          "/api/tasks",
          "/api/approvals",
          "/api/questions",
          "/api/threads",
        ].includes(path) ||
        path.startsWith("/api/log")
      ) {
        return json([]);
      }
      return json({ error: "nope" }, 404);
    },
  );
  return posted;
}

beforeEach(() => {
  calls.count = 0;
  calls.queue = 0;
  vi.stubGlobal("EventSource", FakeSource);
  vi.stubGlobal("matchMedia", (query: string) => ({
    matches: false,
    media: query,
    addEventListener: () => {},
    removeEventListener: () => {},
    addListener: () => {},
    removeListener: () => {},
  }));
  window.history.replaceState(null, "", "/evals/labels");
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const navCount = () => {
  const el = document.getElementById("nav-count-evals");
  return el?.textContent?.trim() ?? null;
};

const labelFirst = async () => {
  await screen.findByText("3 to label · 0 disagree");
  await waitFor(() => expect(navCount()).toBe("3 to label"));
  vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout"] });
  const first = document.querySelector("[data-key]") as HTMLElement;
  fireEvent.click(within(first).getByRole("button", { name: /^Fail/ }));
};

describe("the nav's evals count", () => {
  it("drops at once when a label is made, and stays right once it is sent", async () => {
    const posted = serve();
    render(<App />);
    await labelFirst();
    expect(screen.getByText("2 to label · 0 disagree")).toBeTruthy();
    expect(navCount()).toBe("2 to label");
    await act(async () => {
      vi.advanceTimersByTime(10_000);
    });
    vi.useRealTimers();
    await waitFor(() => expect(posted).toEqual(["t_1"]));
    await waitFor(() => expect(navCount()).toBe("2 to label"));
  });

  it("goes back up when a label is undone", async () => {
    serve();
    render(<App />);
    await labelFirst();
    expect(navCount()).toBe("2 to label");
    fireEvent.click(screen.getByRole("button", { name: "Undo" }));
    expect(navCount()).toBe("3 to label");
  });

  it("is right after switching views, with a label sent on the way out", async () => {
    const posted = serve();
    render(<App />);
    await labelFirst();
    vi.useRealTimers();
    const nav = screen.getByRole("navigation", { name: "Sections" });
    fireEvent.click(within(nav).getByRole("link", { name: "Tasks" }));
    await waitFor(() => expect(posted).toEqual(["t_1"]));
    await waitFor(() => expect(navCount()).toBe("2 to label"));
  });

  it("is not fetched again while the views change, and the App never reads the queue", async () => {
    serve();
    window.history.replaceState(null, "", "/tasks");
    render(<App />);
    await waitFor(() => expect(navCount()).toBe("3 to label"));
    // The page's first load bumps the refresh signal once, which fetches it again.
    await new Promise((r) => setTimeout(r, 100));
    const loaded = calls.count;
    expect(loaded).toBeGreaterThan(0);
    const nav = screen.getByRole("navigation", { name: "Sections" });
    for (const name of [/^Evals/, /^Tasks/, /^Agents/]) {
      fireEvent.click(within(nav).getByRole("link", { name }));
      await new Promise((r) => setTimeout(r, 20));
    }
    expect(calls.count).toBe(loaded);
    expect(calls.queue).toBe(0);
    expect(navCount()).toBe("3 to label");
  });

  it("shows the server's count again after a skip and leaving the queue", async () => {
    const posted = serve();
    render(<App />);
    await screen.findByText("3 to label · 0 disagree");
    await waitFor(() => expect(navCount()).toBe("3 to label"));
    const first = document.querySelector("[data-key]") as HTMLElement;
    fireEvent.click(within(first).getByRole("button", { name: /^Skip/ }));
    // The skip is only local: the queue and the nav drop, nothing is sent.
    expect(screen.getByText("2 to label · 0 disagree")).toBeTruthy();
    expect(navCount()).toBe("2 to label");
    const nav = screen.getByRole("navigation", { name: "Sections" });
    fireEvent.click(within(nav).getByRole("link", { name: "Tasks" }));
    await waitFor(() => expect(navCount()).toBe("3 to label"));
    expect(posted).toEqual([]);
  });

  it("is fetched again when a label is sent", async () => {
    const posted = serve();
    render(<App />);
    await labelFirst();
    const before = calls.count;
    await act(async () => {
      vi.advanceTimersByTime(10_000);
    });
    vi.useRealTimers();
    await waitFor(() => expect(posted).toEqual(["t_1"]));
    await waitFor(() => expect(calls.count).toBe(before + 1));
    const nav = screen.getByRole("navigation", { name: "Sections" });
    fireEvent.click(within(nav).getByRole("link", { name: "Tasks" }));
    await waitFor(() => expect(navCount()).toBe("2 to label"));
    expect(calls.count).toBe(before + 1);
  });
});

// @vitest-environment jsdom
// The nav's "N to label" follows the label queue inside the App: after each
// label and after the view changes, not only when the page loads.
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
      if (path === "/api/evals/labels/queue") return json([...queue]);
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
});

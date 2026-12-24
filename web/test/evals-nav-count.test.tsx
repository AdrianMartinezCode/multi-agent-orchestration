// @vitest-environment jsdom
// The nav's "N to label" is the items that need the human or failed, from
// GET /api/evals/labelling: fetched when the page loads and after each label,
// not when the view changes.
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
import type { LabellingItem } from "../../src/features/evals/domain/labelling.ts";
import { App } from "../src/App.tsx";

class FakeSource {
  onopen: (() => void) | null = null;
  onerror: (() => void) | null = null;
  constructor(readonly url: string) {}
  addEventListener() {}
  close() {}
}

const item = (
  taskId: string,
  state: LabellingItem["state"] = "needs_human",
): LabellingItem => ({
  taskId,
  agent: "builder",
  rubric: "overall",
  rubricSha: "abcdef1234567890",
  state,
  reason: state === "needs_human" ? "unsure" : null,
  labelTaskId: null,
  attempts: 0,
  startedAt: null,
  label: null,
  agentVerdict: null,
  rationale: null,
  evidence: [],
  costUsd: null,
  error: null,
  judges: [],
  feedback: null,
  judgedAt: "2026-12-18T10:00:00.000Z",
});

/** Reads of the labelling view, and of the endpoints it replaced. */
const calls = { view: 0, old: 0 };

/** A server where a posted label takes its item off what needs the human. */
function serve() {
  const items = [
    item("t_1"),
    item("t_2"),
    item("t_3", "failed"),
    item("t_4", "queued"),
  ];
  const posted: string[] = [];
  vi.stubGlobal(
    "fetch",
    async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = new URL(String(input), "http://localhost");
      const path = url.pathname;
      const json = (data: unknown, status = 200) =>
        new Response(JSON.stringify(data), { status });
      if (path === "/api/evals/labelling") {
        calls.view++;
        const counts = {
          queued: 0,
          working: 0,
          labelled: 0,
          needs_human: 0,
          failed: 0,
        };
        for (const i of items) counts[i.state]++;
        const state = url.searchParams.get("state");
        const offset = Number(url.searchParams.get("offset") || 0);
        const limit = Number(url.searchParams.get("limit") || 50);
        return json({
          settings: { enabled: true, maxRunning: 2, dailyUsd: 5, taskUsd: 1 },
          today: { spentUsd: 0, capUsd: 5 },
          counts,
          items: items
            .filter((i) => !state || i.state === state)
            .slice(offset, offset + limit),
        });
      }
      if (
        path === "/api/evals/labels/count" ||
        path === "/api/evals/labels/queue"
      ) {
        calls.old++;
        return json({ error: "gone" }, 404);
      }
      if (path === "/api/evals/labels") {
        const id = JSON.parse(String(init?.body)).task_id as string;
        posted.push(id);
        const found = items.find((i) => i.taskId === id) as LabellingItem;
        found.state = "labelled";
        found.label = {
          verdict: "fail",
          by: "human",
          at: found.judgedAt,
          rubricSha: null,
          model: null,
        };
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
  calls.view = 0;
  calls.old = 0;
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
(await import("@testing-library/react")).configure({
  getElementError: (m) => new Error(m ?? ""),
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

const loaded = () =>
  waitFor(() => expect(document.querySelector("[data-key]")).toBeTruthy());

const labelFirst = async () => {
  await loaded();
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

  it("is not fetched again while the views change, and the old endpoints are not read", async () => {
    serve();
    window.history.replaceState(null, "", "/tasks");
    render(<App />);
    await waitFor(() => expect(navCount()).toBe("3 to label"));
    // The page's first load bumps the refresh signal once, which fetches it again.
    await new Promise((r) => setTimeout(r, 100));
    const before = calls.view;
    expect(before).toBeGreaterThan(0);
    const nav = screen.getByRole("navigation", { name: "Sections" });
    for (const name of [/^Evals/, /^Tasks/, /^Agents/]) {
      fireEvent.click(within(nav).getByRole("link", { name }));
      await new Promise((r) => setTimeout(r, 20));
    }
    expect(calls.view).toBe(before);
    expect(calls.old).toBe(0);
    expect(navCount()).toBe("3 to label");
  });

  it("shows the server's count again after a skip and leaving the page", async () => {
    const posted = serve();
    render(<App />);
    await loaded();
    await waitFor(() => expect(navCount()).toBe("3 to label"));
    const first = document.querySelector("[data-key]") as HTMLElement;
    // The skip is only local: nothing is sent.
    fireEvent.click(within(first).getByRole("button", { name: /^Skip/ }));
    const nav = screen.getByRole("navigation", { name: "Sections" });
    fireEvent.click(within(nav).getByRole("link", { name: "Tasks" }));
    await waitFor(() => expect(navCount()).toBe("3 to label"));
    expect(posted).toEqual([]);
  });

  it("is fetched again when a label is sent", async () => {
    const posted = serve();
    render(<App />);
    await labelFirst();
    const before = calls.view;
    await act(async () => {
      vi.advanceTimersByTime(10_000);
    });
    vi.useRealTimers();
    await waitFor(() => expect(posted).toEqual(["t_1"]));
    await waitFor(() => expect(calls.view).toBeGreaterThan(before));
    await new Promise((r) => setTimeout(r, 100));
    const after = calls.view;
    const nav = screen.getByRole("navigation", { name: "Sections" });
    fireEvent.click(within(nav).getByRole("link", { name: "Tasks" }));
    await waitFor(() => expect(navCount()).toBe("2 to label"));
    expect(calls.view).toBe(after);
  });
});

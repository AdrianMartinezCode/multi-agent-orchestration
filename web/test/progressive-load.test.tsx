// @vitest-environment jsdom
import {
  act,
  cleanup,
  render,
  renderHook,
  screen,
  waitFor,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { Nav } from "../src/components/Nav.tsx";
import { Transcript } from "../src/components/Transcript.tsx";
import { useWorld } from "../src/hooks/useWorld.ts";
import { initialState, type UiState } from "../src/model.ts";
import type { AgentCard, LogRow, Task, ThreadSummary } from "../src/wire.ts";

vi.mock("../src/api.ts", () => ({
  api: {
    agents: vi.fn(),
    teams: vi.fn(),
    plugins: vi.fn(),
    log: vi.fn(),
    approvals: vi.fn(),
    questions: vi.fn(),
    threads: vi.fn(),
    tasks: vi.fn(),
    workflows: vi.fn(),
  },
}));
const { api } = await import("../src/api.ts");

/** A stand-in EventSource that never opens. */
class FakeSource {
  onopen: (() => void) | null = null;
  onerror: (() => void) | null = null;
  constructor(readonly url: string) {}
  addEventListener() {}
  close() {}
}

const summary = (id: string): ThreadSummary => ({
  id,
  root: "human",
  title: `Thread ${id}`,
  messages: 1,
  lastAt: "2026-12-01T10:00:00.000Z",
  active: 0,
  activeAgents: [],
  needsYou: 0,
  failed: false,
});
const architect: AgentCard = {
  id: "architect",
  state: "idle",
  pending: 0,
  queued: 0,
};
const working = {
  id: "t_1",
  agent: "architect",
  requestedBy: "human",
  thread: "task:t_1",
  input: "do it",
  state: "working",
  costUsd: 0,
  createdAt: "2026-12-01T10:00:00.000Z",
  updatedAt: "2026-12-01T10:00:00.000Z",
} as Task;

beforeEach(() => {
  vi.stubGlobal("EventSource", FakeSource);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.resetAllMocks();
});

describe("useWorld loads each piece when its own request returns", () => {
  it("shows threads, open tasks and agents while the log is still pending, and loaded after", async () => {
    let resolveLog: (rows: LogRow[]) => void = () => {};
    vi.mocked(api.log).mockReturnValue(
      new Promise<LogRow[]>((r) => {
        resolveLog = r;
      }),
    );
    vi.mocked(api.agents).mockResolvedValue([architect]);
    vi.mocked(api.teams).mockResolvedValue([]);
    vi.mocked(api.plugins).mockResolvedValue({ plugins: [] });
    vi.mocked(api.approvals).mockResolvedValue([]);
    vi.mocked(api.questions).mockResolvedValue([]);
    vi.mocked(api.threads).mockResolvedValue([summary("t1"), summary("t2")]);
    vi.mocked(api.tasks).mockResolvedValue([working]);

    const { result } = renderHook(() => useWorld());
    await waitFor(() => expect(result.current.threads).toHaveLength(2));
    await waitFor(() => expect(result.current.openTasks).toBe(1));
    await waitFor(() => expect(result.current.state.agents).toHaveLength(1));
    expect(result.current.state.loaded).toBe(false);

    await act(async () => resolveLog([]));
    await waitFor(() => expect(result.current.state.loaded).toBe(true));
  });
});

describe("Nav before the first load", () => {
  const props = {
    view: "threads" as const,
    onView: vi.fn(),
    onNeedsYou: vi.fn(),
    conn: "live" as const,
    updatedAt: null,
    onPick: vi.fn(),
  };
  const described = (name: string) =>
    screen.getByRole("link", { name }).getAttribute("aria-describedby");

  it("shows no counts and says Loading…, then real numbers, zeros included", () => {
    render(<Nav {...props} counts={{}} waiting={null} />);
    expect(screen.getByRole("button", { name: "Loading…" })).toBeTruthy();
    expect(screen.queryByText("Nothing waiting")).toBeNull();
    expect(screen.queryByText(/\b0\b/)).toBeNull();
    for (const name of ["Threads", "Tasks", "Agents"]) {
      expect(described(name)).toBeNull();
    }
    cleanup();
    render(
      <Nav
        {...props}
        counts={{ threads: 0, tasksOpen: 0, agentsBusy: 0 }}
        waiting={0}
      />,
    );
    expect(screen.getByText("0 open")).toBeTruthy();
    expect(screen.getByText("0 busy")).toBeTruthy();
    expect(
      screen.getByRole("button", { name: "Nothing waiting" }),
    ).toBeTruthy();
  });
});

describe("Transcript of a thread with no rows", () => {
  const show = (state: UiState) =>
    render(<Transcript state={state} items={[]} onOpen={() => {}} />);

  it("says Loading… until the log is loaded, then Nothing here yet.", () => {
    const state = { ...initialState, selected: "t1", loaded: false } as UiState;
    const view = show(state);
    expect(screen.getByText("Loading…")).toBeTruthy();
    expect(screen.queryByText("Nothing here yet.")).toBeNull();
    view.unmount();
    show({ ...state, loaded: true } as UiState);
    expect(screen.getByText("Nothing here yet.")).toBeTruthy();
    expect(screen.queryByText("Loading…")).toBeNull();
  });
});

// @vitest-environment jsdom
// Redesign step 10: workflow chips on team and agent cards, and the step chip on
// thread rows, the thread header, the People tab and task rows.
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
import { api } from "../src/api.ts";
import { AgentBoard } from "../src/components/AgentBoard.tsx";
import { AgentDetails } from "../src/components/AgentDetails.tsx";
import { PeopleTab } from "../src/components/PeopleTab.tsx";
import { TaskList } from "../src/components/TaskList.tsx";
import { ThreadHeader } from "../src/components/ThreadHeader.tsx";
import { ThreadList } from "../src/components/ThreadList.tsx";
import { WorkflowChip } from "../src/components/WorkflowChip.tsx";
import { WorkflowDetailPane } from "../src/components/WorkflowDetailPane.tsx";
import { OpenRouteContext } from "../src/hooks/openRoute.ts";
import { clearStepIds } from "../src/hooks/useStepIds.ts";
import { initialState, type UiState } from "../src/model.ts";
import type {
  AgentCard,
  Task,
  TeamView,
  ThreadSummary,
  WorkflowDetail,
} from "../src/wire.ts";

const IDS = ["spec", "build", "review", "fix", "finish"];

const detail = (steps = IDS): WorkflowDetail => ({
  name: "dev-change",
  owner: "team",
  ownerId: "dev",
  files: steps.length,
  subWorkflows: 0,
  attachedBy: ["team:dev"],
  errors: [],
  dir: "/x/dev-change",
  body: "Take a change to a merged branch.",
  steps: steps.map((id) => ({ id, title: id })),
  runs: [],
});

let workflow: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  clearStepIds();
  workflow = vi.spyOn(api, "workflow").mockResolvedValue(detail());
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

const card = (id: string, extra: Partial<AgentCard> = {}): AgentCard => ({
  id,
  state: "idle",
  pending: 0,
  queued: 0,
  ...extra,
});

const team = (id: string, workflows: string[]): TeamView => ({
  id,
  name: `Team ${id}`,
  description: "",
  lead: "lead",
  members: ["lead", "builder"],
  workflows,
});

describe("Agents view: attachments", () => {
  const state: UiState = {
    ...initialState,
    teams: [
      team("dev", ["dev-change"]),
      { ...team("ml", []), lead: "researcher", members: ["researcher"] },
    ],
    agents: [
      card("lead"),
      card("builder", {
        workflows: [{ name: "dev-change", steps: ["build", "fix"] }],
      }),
      card("researcher"),
    ],
  };
  const board = () =>
    render(
      <AgentBoard
        state={state}
        threads={[]}
        onDetails={() => {}}
        onThread={() => {}}
      />,
    );

  it("check 27: team dev shows a chip linking to its workflow", () => {
    board();
    const dev = screen.getByRole("region", { name: "Team dev" });
    const link = within(dev).getByRole("link", {
      name: "Workflow: dev-change",
    });
    expect(link.getAttribute("href")).toBe("/workflows/dev-change");
  });

  it("check 27: builder shows 'dev-change: build, fix' as a link", () => {
    board();
    const builder = screen.getByRole("article", { name: "builder" });
    const link = within(builder).getByRole("link", {
      name: "dev-change: build, fix",
    });
    expect(link.getAttribute("href")).toBe("/workflows/dev-change");
  });

  it("check 28: a team and agents in no workflow show no chip", () => {
    board();
    const ml = screen.getByRole("region", { name: "Team ml" });
    // The team's own heading is a link now (to its drawer); no workflow chip is.
    expect(within(ml).queryByRole("link", { name: /^Workflow/ })).toBeNull();
    const researcher = screen.getByRole("article", { name: "researcher" });
    expect(within(researcher).queryByRole("link")).toBeNull();
    expect(within(researcher).queryByText(/dev-change/)).toBeNull();
  });

  it("opens the workflow through the page's router when a chip is clicked", () => {
    const open = vi.fn();
    render(
      <OpenRouteContext.Provider value={open}>
        <AgentBoard
          state={state}
          threads={[]}
          onDetails={() => {}}
          onThread={() => {}}
        />
      </OpenRouteContext.Provider>,
    );
    fireEvent.click(
      screen.getByRole("link", { name: "dev-change: build, fix" }),
    );
    expect(open).toHaveBeenCalledWith({ view: "workflows", id: "dev-change" });
  });
});

describe("agent details drawer", () => {
  it("shows the agent's workflows with their steps", async () => {
    vi.spyOn(api, "agent").mockResolvedValue({
      id: "builder",
      workflows: ["dev-change"],
      definition: { error: "none" },
      rules: { facts: [], reaches: [], files: [] },
      sessions: [],
      pending: [],
      live: [],
      approvals: [],
      instances: [],
      turns: [],
    } as never);
    vi.spyOn(api, "tasks").mockResolvedValue([]);
    render(
      <AgentDetails
        id="builder"
        card={card("builder", {
          workflows: [{ name: "dev-change", steps: ["build", "fix"] }],
        })}
        onClose={() => {}}
      />,
    );
    const link = await screen.findByRole("link", {
      name: "dev-change: build, fix",
    });
    expect(link.getAttribute("href")).toBe("/workflows/dev-change");
  });
});

describe("WorkflowChip", () => {
  it("reads 'dev-change · build 2/5' once the workflow's steps are known", async () => {
    render(<WorkflowChip workflow="dev-change" step="build" link />);
    // Before the steps arrive the chip still says where the run is.
    expect(screen.getByText("dev-change · build")).toBeTruthy();
    expect(await screen.findByText("dev-change · build 2/5")).toBeTruthy();
  });

  it("asks for each workflow's steps once, however many chips show it", async () => {
    render(
      <>
        <WorkflowChip workflow="dev-change" step="build" />
        <WorkflowChip workflow="dev-change" step="review" />
        <WorkflowChip workflow="dev-change" step="fix" />
      </>,
    );
    await screen.findByText("dev-change · review 3/5");
    expect(workflow).toHaveBeenCalledTimes(1);
  });

  it("shows just the workflow when the run has no step, and never fetches", () => {
    render(<WorkflowChip workflow="dev-change" />);
    expect(screen.getByText("dev-change")).toBeTruthy();
    expect(workflow).not.toHaveBeenCalled();
  });

  it("keeps the words without a position when the workflow cannot be read", async () => {
    workflow.mockRejectedValue(new Error("no workflow"));
    render(<WorkflowChip workflow="gone" step="build" />);
    await waitFor(() => expect(workflow).toHaveBeenCalled());
    expect(screen.getByText("gone · build")).toBeTruthy();
  });

  describe("an adaptive workflow", () => {
    // The library has 8 steps; each run's plan picks its own (UX report
    // t_daaa6497, bug 5: the chip said "build 2/8" for a plan of 5).
    const LIBRARY = [
      "spec",
      "build",
      "review",
      "fix",
      "docs",
      "ui",
      "verify",
      "finish",
    ];
    const plan = (task: string, ids: string[]) => ({
      task,
      steps: ids.map((id) => ({ id })),
    });
    const adaptive = (plans: ReturnType<typeof plan>[]): WorkflowDetail => ({
      ...detail(LIBRARY),
      name: "adaptive-change",
      kind: "adaptive",
      kindView: {
        settings: {},
        library: LIBRARY.map((name) => ({ name })),
        plans,
      },
    });
    const PLAN = plan("t_a", ["spec", "build", "review", "fix", "finish"]);

    it("counts the steps of the run's own plan, not the library", async () => {
      workflow.mockResolvedValue(adaptive([PLAN]));
      render(
        <WorkflowChip workflow="adaptive-change" step="build" task="t_a" />,
      );
      expect(
        await screen.findByText("adaptive-change · build 2/5"),
      ).toBeTruthy();
    });

    it("never counts the library: with no task it keeps the words only", async () => {
      workflow.mockResolvedValue(adaptive([PLAN]));
      render(<WorkflowChip workflow="adaptive-change" step="build" />);
      await waitFor(() => expect(workflow).toHaveBeenCalled());
      await act(async () => {});
      expect(screen.getByText("adaptive-change · build")).toBeTruthy();
    });

    it("reads again once when a run's plan is newer than what it has", async () => {
      workflow
        .mockResolvedValueOnce(adaptive([PLAN]))
        .mockResolvedValue(adaptive([PLAN, plan("t_b", ["spec", "build"])]));
      render(
        <>
          <WorkflowChip workflow="adaptive-change" step="build" task="t_a" />
          <WorkflowChip workflow="adaptive-change" step="build" task="t_b" />
          <WorkflowChip workflow="adaptive-change" step="spec" task="t_b" />
        </>,
      );
      expect(
        await screen.findByText("adaptive-change · build 2/2"),
      ).toBeTruthy();
      expect(screen.getByText("adaptive-change · spec 1/2")).toBeTruthy();
      expect(screen.getByText("adaptive-change · build 2/5")).toBeTruthy();
      expect(workflow).toHaveBeenCalledTimes(2);
    });

    it("gives up after that one read when the run has no plan", async () => {
      workflow.mockResolvedValue(adaptive([PLAN]));
      render(
        <>
          <WorkflowChip workflow="adaptive-change" step="build" task="t_x" />
          <WorkflowChip workflow="adaptive-change" step="build" task="t_y" />
        </>,
      );
      await waitFor(() => expect(workflow).toHaveBeenCalledTimes(2));
      await act(async () => {});
      expect(screen.getAllByText("adaptive-change · build")).toHaveLength(2);
      expect(workflow).toHaveBeenCalledTimes(2);
    });
  });

  it("is a link only when asked: rows that are buttons hold plain text", () => {
    const { container } = render(
      <WorkflowChip workflow="dev-change" step="build" />,
    );
    expect(container.querySelector("a")).toBeNull();
  });
});

const NOW = Date.parse("2026-12-09T12:00:00.000Z");
const thread = (over: Partial<ThreadSummary>): ThreadSummary => ({
  id: "t1",
  root: "human",
  title: "Add a filter",
  messages: 3,
  lastAt: new Date(NOW - 1000).toISOString(),
  active: 0,
  activeAgents: [],
  needsYou: 0,
  failed: false,
  ...over,
});

describe("thread rows", () => {
  it("check 29: a thread with a workflow shows its step chip", async () => {
    render(
      <ThreadList
        state={initialState}
        threads={[thread({ workflow: "dev-change", step: "build" })]}
        selected={null}
        onSelect={() => {}}
        now={NOW}
      />,
    );
    expect(await screen.findByText("dev-change · build 2/5")).toBeTruthy();
  });

  it("shows nothing for a thread with no workflow", () => {
    const { container } = render(
      <ThreadList
        state={initialState}
        threads={[thread({})]}
        selected={null}
        onSelect={() => {}}
        now={NOW}
      />,
    );
    expect(container.querySelector(".wf-chip")).toBeNull();
    expect(workflow).not.toHaveBeenCalled();
  });
});

describe("thread header and People tab", () => {
  it("the header shows the step chip as a link to the workflow", async () => {
    render(
      <ThreadHeader
        thread="t1"
        title="Add a filter"
        info={{
          state: "running",
          activeAgents: [],
          messages: 3,
          workflow: "dev-change",
          step: "review",
        }}
        flowOpen={false}
        onFlow={() => {}}
      />,
    );
    const link = await screen.findByRole("link", {
      name: "dev-change · review 3/5",
    });
    expect(link.getAttribute("href")).toBe("/workflows/dev-change");
  });

  it("the header shows no chip without a workflow", () => {
    render(
      <ThreadHeader
        thread="t1"
        title="Add a filter"
        info={{ state: "running", activeAgents: [], messages: 3 }}
        flowOpen={false}
        onFlow={() => {}}
      />,
    );
    expect(screen.queryByRole("link")).toBeNull();
  });

  it("the People tab shows the step chip with the thread total", async () => {
    vi.stubGlobal("fetch", async () => new Response("[]", { status: 200 }));
    render(
      <PeopleTab
        state={{ ...initialState, selected: "t1" }}
        thread="t1"
        summary={thread({ workflow: "dev-change", step: "fix" })}
        onDetails={() => {}}
        onError={() => {}}
      />,
    );
    const link = await screen.findByRole("link", {
      name: "dev-change · fix 4/5",
    });
    expect(link.getAttribute("href")).toBe("/workflows/dev-change");
  });
});

describe("task rows", () => {
  const task = (id: string, over: Partial<Task> = {}): Task => ({
    id,
    agent: "lead",
    requestedBy: "human",
    thread: `task:${id}`,
    input: "Workflow: dev-change, file: spec.md",
    state: "working",
    costUsd: 0.1,
    createdAt: "2026-12-01T10:00:00.000Z",
    updatedAt: "2026-12-01T10:00:00.000Z",
    ...over,
  });

  it("check 29: a workflow task shows its step chip in Tasks", async () => {
    render(
      <TaskList
        tasks={[
          task("a", { workflow: "dev-change", step: "build" }),
          task("b", { input: "plain request" }),
        ]}
        teams={[]}
        selected={null}
        onSelect={() => {}}
        onNew={() => {}}
      />,
    );
    expect(await screen.findByText("dev-change · build 2/5")).toBeTruthy();
    const plain = screen.getByText("plain request").closest("button");
    expect(plain?.textContent).not.toContain("dev-change");
  });
});

describe("workflow detail title", () => {
  const open = (narrow?: boolean) =>
    render(
      <WorkflowDetailPane
        name="dev-change"
        onOpen={() => {}}
        {...(narrow !== undefined && { narrow })}
      />,
    );

  it("is the page's h1 on wide screens", async () => {
    open(false);
    expect(
      (await screen.findByRole("heading", { level: 1, name: "dev-change" }))
        .textContent,
    ).toBe("dev-change");
  });

  it("is an h2 on narrow screens, where the top bar has the h1", async () => {
    open(true);
    expect(
      await screen.findByRole("heading", { level: 2, name: "dev-change" }),
    ).toBeTruthy();
    expect(screen.queryByRole("heading", { level: 1 })).toBeNull();
  });
});

// @vitest-environment jsdom
// The Workflows view (redesign step 9): list pane, steps, runs, where it is attached.
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { WorkflowsView } from "../src/components/WorkflowsView.tsx";
import { when } from "../src/format.ts";
import type {
  WorkflowDetail,
  WorkflowListing,
  WorkflowRow,
} from "../src/wire.ts";

const row = (over: Partial<WorkflowRow> = {}): WorkflowRow => ({
  name: "dev-change",
  owner: "team",
  ownerId: "dev",
  description: "Spec, build, review, fix, finish a code change",
  files: 6,
  subWorkflows: 0,
  attachedBy: ["agent:builder", "team:dev"],
  errors: [],
  runs: 7,
  running: 2,
  ...over,
});

const listing: WorkflowListing = {
  workflows: [
    row(),
    row({
      name: "ui-iteration",
      owner: "shared",
      description: "Evaluate, design, build",
      attachedBy: [],
      runs: 0,
      running: 0,
    }),
    row({
      name: "nightly-research",
      owner: "agent",
      ownerId: "researcher",
      attachedBy: ["agent:researcher"],
      errors: [
        'steps/02-collect.md: unknown agent "scraper"',
        "steps/03-x.md: missing name",
      ],
      runs: 0,
      running: 0,
    }),
  ],
  errors: [],
  unresolved: [],
};

const { runs: _r, running: _g, ...base } = row();
const detail: WorkflowDetail = {
  ...base,
  dir: "/root/teams/dev/workflows/dev-change",
  body: "Take a change from a request to a merged branch.",
  steps: [
    {
      id: "spec",
      order: 1,
      title: "Write the spec",
      agent: "lead",
      next: ["build"],
    },
    {
      id: "build",
      order: 2,
      title: "Build it",
      agent: "builder",
      next: ["review"],
    },
    {
      id: "review",
      order: 3,
      title: "Review it",
      agent: "reviewer",
      next: ["fix", "finish"],
    },
    {
      id: "fix",
      order: 4,
      title: "Fix it",
      agent: "builder",
      next: ["review"],
    },
    { id: "finish", order: 5, title: "Report", gate: "human" },
  ],
  runs: [
    {
      task: "t_d80de021",
      title: "Redesign the page shell",
      state: "input-required",
      costUsd: 1.84,
      budgetUsd: 4,
      step: "review",
      stepIndex: 3,
      steps: 5,
      thread: "task:t_d80de021",
      createdAt: "2026-12-09T13:02:11.000Z",
    },
    {
      task: "t_3d7d8e3e",
      title: "Evaluate the page",
      state: "completed",
      costUsd: 2.1,
      steps: 5,
      thread: "task:t_3d7d8e3e",
      createdAt: "2026-12-08T18:40:00.000Z",
    },
  ],
};

let calls: string[] = [];
const stubFetch = (answer: (path: string) => Response) =>
  vi.stubGlobal("fetch", async (path: string) => {
    calls.push(path);
    return answer(path);
  });
const json = (data: unknown, status = 200) =>
  new Response(JSON.stringify(data), { status });

beforeEach(() => {
  calls = [];
  stubFetch((path) =>
    path === "/api/workflows/dev-change"
      ? json(detail)
      : json({ error: "no workflow" }, 404),
  );
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const doneTextOf = (tr: HTMLElement | undefined) => tr?.textContent ?? "";

type Props = Parameters<typeof WorkflowsView>[0];
const show = (over: Partial<Props> = {}) => {
  const props: Props = {
    listing,
    error: "",
    onRetry: vi.fn(),
    selected: null,
    onSelect: vi.fn(),
    onOpen: vi.fn(),
    ...over,
  };
  render(<WorkflowsView {...props} />);
  return props;
};

describe("the list pane", () => {
  it("shows each workflow with its owner, description and run counts", () => {
    show();
    const list = screen.getByRole("navigation", { name: "Workflows" });
    const dev = within(list).getByRole("link", { name: /dev-change/ });
    expect(dev.textContent).toContain("team dev");
    expect(dev.textContent).toContain("Spec, build, review");
    expect(dev.textContent).toContain("2 running · 7 runs");
    const ui = within(list).getByRole("link", { name: /ui-iteration/ });
    expect(ui.textContent).toContain("shared");
    expect(ui.textContent).toContain("not attached · 0 runs");
  });

  it("marks the selected workflow as the current page", () => {
    show({ selected: "ui-iteration" });
    const list = screen.getByRole("navigation", { name: "Workflows" });
    const current = within(list)
      .getAllByRole("link")
      .filter((a) => a.getAttribute("aria-current") === "page");
    expect(current.map((a) => a.getAttribute("href"))).toEqual([
      "/workflows/ui-iteration",
    ]);
  });

  it("selects on a plain click and leaves a modified click to the browser", () => {
    const props = show();
    const link = screen.getByRole("link", { name: /ui-iteration/ });
    expect(fireEvent.click(link, { ctrlKey: true })).toBe(true);
    expect(props.onSelect).not.toHaveBeenCalled();
    expect(fireEvent.click(link)).toBe(false);
    expect(props.onSelect).toHaveBeenCalledWith("ui-iteration");
  });

  it("filters by the search box and says when nothing matches", () => {
    show();
    const box = screen.getByRole("searchbox", { name: "Search workflows" });
    fireEvent.change(box, { target: { value: "nightly" } });
    const list = screen.getByRole("navigation", { name: "Workflows" });
    expect(within(list).getAllByRole("link")).toHaveLength(1);
    fireEvent.change(box, { target: { value: "zzz" } });
    expect(screen.getByText("No workflows match “zzz”.")).toBeTruthy();
  });

  it("shows an error chip and the first error of a broken workflow", () => {
    show();
    const broken = screen.getByRole("link", { name: /nightly-research/ });
    expect(within(broken).getByText("2 errors")).toBeTruthy();
    expect(broken.textContent).toContain(
      'steps/02-collect.md: unknown agent "scraper"',
    );
  });

  it("says how to add a workflow when there are none", () => {
    show({ listing: { workflows: [], errors: [], unresolved: [] } });
    expect(
      screen.getByText(
        "No workflows yet. Add a folder with WORKFLOW.md under a team, an agent or workflows/.",
      ),
    ).toBeTruthy();
  });

  it("shows skeleton rows while the first load runs, not a spinner", () => {
    show({ listing: null });
    expect(document.querySelectorAll(".skeleton").length).toBeGreaterThan(0);
    expect(screen.queryByRole("progressbar")).toBeNull();
  });

  it("says Could not load workflows with the reason, and Try again retries", () => {
    const props = show({ listing: null, error: "server answered 500" });
    expect(
      screen.getByText("Could not load workflows: server answered 500"),
    ).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    expect(props.onRetry).toHaveBeenCalledTimes(1);
  });

  it("keeps the list when a refresh fails", () => {
    show({ error: "server answered 500" });
    expect(screen.getByRole("link", { name: /dev-change/ })).toBeTruthy();
    expect(screen.getByText(/Could not load workflows/)).toBeTruthy();
  });
});

describe("the detail pane", () => {
  it("asks to pick one when none is selected", () => {
    show();
    expect(
      screen.getByText("Select a workflow to see its steps and runs."),
    ).toBeTruthy();
    expect(calls).toEqual([]);
  });

  it("shows the header, the description and the folder with its file count", async () => {
    show({ selected: "dev-change" });
    expect(
      await screen.findByRole("heading", { level: 1, name: "dev-change" }),
    ).toBeTruthy();
    // The heading shows from the name at once; the rest comes with the fetch.
    expect(
      await screen.findByText(/Take a change from a request/),
    ).toBeTruthy();
    // The folder's absolute host path is not shown, only its file count.
    expect(screen.getByText("6 files")).toBeTruthy();
    expect(screen.queryByText(/\/root\/teams/)).toBeNull();
  });

  it("shows the 5 steps in order, with reviewer on step 3 (check 22)", async () => {
    show({ selected: "dev-change" });
    const steps = await screen.findByRole("list", { name: "Steps" });
    const items = within(steps).getAllByRole("listitem");
    expect(items.map((li) => li.querySelector(".step-k")?.textContent)).toEqual(
      ["1 · spec", "2 · build", "3 · review", "4 · fix", "5 · finish"],
    );
    expect(items[2]?.textContent).toContain("reviewer");
    expect(items[2]?.textContent).toContain("Review it");
  });

  it("shows the human gate on step 5 (check 23)", async () => {
    show({ selected: "dev-change" });
    const steps = await screen.findByRole("list", { name: "Steps" });
    const last = within(steps).getAllByRole("listitem")[4];
    expect(last?.textContent).toContain("you approve (gate: human)");
  });

  it("states the fix-to-review loop", async () => {
    show({ selected: "dev-change" });
    expect(
      await screen.findByText("fix goes back to review (next: review)"),
    ).toBeTruthy();
  });

  it("shows how many runs are at a step", async () => {
    show({ selected: "dev-change" });
    const steps = await screen.findByRole("list", { name: "Steps" });
    const review = within(steps).getAllByRole("listitem")[2];
    expect(review?.textContent).toContain("1 run here");
    expect(
      within(steps).getAllByRole("listitem")[1]?.textContent,
    ).not.toContain("run here");
  });

  it("lists the runs with a step chip review 3/5, state, cost and start (check 24)", async () => {
    show({ selected: "dev-change" });
    const table = await screen.findByRole("table", { name: "Runs" });
    const [head, open, done] = within(table).getAllByRole("row");
    expect(
      within(head as HTMLElement)
        .getAllByRole("columnheader")
        .map((c) => c.textContent),
    ).toEqual(["Task", "Request", "Step", "State", "Cost", "Started"]);
    const openText = open?.textContent ?? "";
    expect(openText).toContain("t_d80de021");
    expect(openText).toContain("Redesign the page shell");
    expect(openText).toContain("review 3/5");
    expect(openText).toContain("needs you");
    expect(openText).toContain("$1.84 of $4.00");
    // The one time format: the clock for today, a date for another day.
    expect(openText).toContain(when("2026-12-09T13:02:11.000Z"));
    expect(doneTextOf(done)).toContain(when("2026-12-08T18:40:00.000Z"));
    const doneText = done?.textContent ?? "";
    expect(doneText).toContain("completed");
    expect(doneText).not.toContain("review");
    expect(screen.getByRole("heading", { name: "Runs · 2" })).toBeTruthy();
  });

  it("opens the task and its thread from a run", async () => {
    const props = show({ selected: "dev-change" });
    const task = await screen.findByRole("link", { name: "t_d80de021" });
    expect(task.getAttribute("href")).toBe("/tasks/t_d80de021");
    fireEvent.click(task);
    expect(props.onOpen).toHaveBeenCalledWith({
      view: "tasks",
      id: "t_d80de021",
    });
    const thread = screen.getByRole("link", {
      name: "Redesign the page shell",
    });
    expect(thread.getAttribute("href")).toBe("/threads/task%3At_d80de021");
    fireEvent.click(thread);
    expect(props.onOpen).toHaveBeenLastCalledWith({
      view: "threads",
      id: "task:t_d80de021",
    });
  });

  it("says there are no runs yet for a workflow with none", async () => {
    stubFetch(() => json({ ...detail, runs: [] }));
    show({ selected: "dev-change" });
    expect(await screen.findByText(/No runs yet/)).toBeTruthy();
    expect(screen.queryByRole("table", { name: "Runs" })).toBeNull();
  });

  it("shows where it is attached: the team and the agents", async () => {
    show({ selected: "dev-change" });
    const attached = await screen.findByRole("region", { name: "Attached to" });
    expect(within(attached).getByText("Team dev")).toBeTruthy();
    expect(within(attached).getByText("Agent builder")).toBeTruthy();
  });

  it("says it is attached to nothing", async () => {
    stubFetch(() => json({ ...detail, attachedBy: [] }));
    show({ selected: "dev-change" });
    expect(
      await screen.findByText(/Not attached to any team or agent/),
    ).toBeTruthy();
  });

  it("shows the error text of a broken workflow, not a blank pane (check 25)", async () => {
    stubFetch(() =>
      json({
        ...detail,
        name: "nightly-research",
        errors: ['steps/02-collect.md: unknown agent "scraper"'],
        steps: [],
        body: "",
        runs: [],
      }),
    );
    show({ selected: "nightly-research" });
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toContain(
      'steps/02-collect.md: unknown agent "scraper"',
    );
    expect(screen.queryByRole("list", { name: "Steps" })).toBeNull();
  });

  it("says a workflow with no root files has no steps", async () => {
    stubFetch(() => json({ ...detail, steps: [], runs: [] }));
    show({ selected: "dev-change" });
    expect(
      await screen.findByText("No steps: this folder has no root files."),
    ).toBeTruthy();
  });

  it("shows Could not load workflow with the reason and retries (check 26)", async () => {
    let fail = true;
    stubFetch(() =>
      fail ? json({ error: "no workflow 'dev-change'" }, 404) : json(detail),
    );
    show({ selected: "dev-change" });
    expect(
      await screen.findByText(
        "Could not load workflow: no workflow 'dev-change'",
      ),
    ).toBeTruthy();
    fail = false;
    fireEvent.click(screen.getByRole("button", { name: "Try again" }));
    await waitFor(() =>
      expect(screen.getByRole("list", { name: "Steps" })).toBeTruthy(),
    );
  });

  it("offers a back link to the list on a phone", () => {
    show({ selected: "dev-change" });
    expect(screen.getByRole("link", { name: "‹ Workflows" })).toBeTruthy();
  });
});

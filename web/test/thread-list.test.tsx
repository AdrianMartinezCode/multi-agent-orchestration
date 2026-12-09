// @vitest-environment jsdom
import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ThreadList } from "../src/components/ThreadList.tsx";
import { initialState, type Row, type UiState } from "../src/model.ts";
import type { Envelope, StoredMessage, ThreadSummary } from "../src/wire.ts";

afterEach(cleanup);

const NOW = Date.parse("2026-12-09T12:00:00.000Z");
const ago = (ms: number) => new Date(NOW - ms).toISOString();
const SEC = 1000;
const HOUR = 3_600_000;
const DAY = 24 * HOUR;

const thread = (over: Partial<ThreadSummary>): ThreadSummary => ({
  id: "t0",
  root: "human",
  title: "Untitled",
  messages: 1,
  lastAt: ago(HOUR),
  active: 0,
  activeAgents: [],
  needsYou: 0,
  failed: false,
  ...over,
});

const running = thread({
  id: "t1",
  title: "Build the parser",
  lastAt: ago(40 * SEC),
  active: 1,
  activeAgents: ["builder"],
  lastAgent: "builder",
  costUsd: 1.84,
});
const oneQuestion = thread({
  id: "t2",
  title: "Pick a database",
  lastAt: ago(3 * HOUR),
  needsYou: 1,
  lastAgent: "researcher",
  costUsd: 0.5,
});
const twoQuestions = thread({
  id: "t3",
  title: "Choose a host",
  lastAt: ago(4 * HOUR),
  needsYou: 2,
  lastAgent: "architect",
  costUsd: 3.2,
});
const failed = thread({
  id: "t4",
  title: "Fix the flaky test",
  lastAt: ago(3 * HOUR),
  failed: true,
  lastAgent: "researcher",
});
const quiet = thread({
  id: "t5",
  title: "Old notes",
  lastAt: ago(5 * DAY),
  costUsd: 0.1,
});
const five = [running, oneQuestion, twoQuestions, failed, quiet];

const message = (to: string, threadId: string): Row => ({
  type: "message",
  at: ago(6 * HOUR),
  message: {
    id: `m-${threadId}`,
    thread: threadId,
    from: "human",
    to,
    body: "go",
    kind: "tell",
    hops: 0,
    createdAt: ago(6 * HOUR),
    status: "done",
    attempts: 0,
  } as StoredMessage,
});

const thinking: Envelope = {
  id: "m1",
  thread: "t1",
  from: "human",
  to: "builder",
  kind: "tell",
  body: "go",
  hops: 0,
  createdAt: ago(40 * SEC),
};

const state: UiState = {
  ...initialState,
  rows: [message("architect", "t3"), message("builder", "t4")],
  threadOf: { m1: "t1" },
  thinking: { m1: thinking },
};

const show = (
  threads: ThreadSummary[] = five,
  over: { selected?: string | null; state?: UiState } = {},
) => {
  const onSelect = vi.fn();
  const view = render(
    <ThreadList
      state={over.state ?? state}
      threads={threads}
      selected={over.selected ?? null}
      onSelect={onSelect}
      now={NOW}
    />,
  );
  return { ...view, onSelect };
};

const scroll = (container: HTMLElement) =>
  container.querySelector(".thread-scroll") as HTMLElement;

const row = (title: string) =>
  screen.getByText(title).closest("button") as HTMLElement;

const press = (name: string) =>
  fireEvent.click(screen.getByRole("button", { name }));

const search = (value: string) =>
  fireEvent.change(
    screen.getByPlaceholderText("Search threads, agents, task ids"),
    { target: { value } },
  );

/** The titles in the order the rows show them. */
const order = (container: HTMLElement, titles: string[]) => {
  const text = scroll(container).textContent ?? "";
  return titles
    .filter((t) => text.includes(t))
    .sort((a, b) => text.indexOf(a) - text.indexOf(b));
};

describe("the thread list header", () => {
  it("has a search box", () => {
    show();
    expect(
      screen.getByPlaceholderText("Search threads, agents, task ids"),
    ).toBeTruthy();
  });

  it("has filter buttons with their counts", () => {
    show();
    const group = screen.getByRole("group", { name: "Filter threads" });
    const names = within(group)
      .getAllByRole("button")
      .map((b) => b.textContent?.replace(/\s+/g, " ").trim());
    expect(names).toEqual(["All 5", "Running 1", "Needs you 2", "Failed 1"]);
  });

  it("presses All at first", () => {
    show();
    expect(
      screen
        .getByRole("button", { name: "All 5" })
        .getAttribute("aria-pressed"),
    ).toBe("true");
    expect(
      screen
        .getByRole("button", { name: "Running 1" })
        .getAttribute("aria-pressed"),
    ).toBe("false");
  });

  it("has a sort select with three orders", () => {
    show();
    const select = screen.getByRole("combobox", { name: "Sort threads" });
    expect(
      within(select)
        .getAllByRole("option")
        .map((o) => o.textContent),
    ).toEqual(["Latest activity", "Cost", "Started"]);
  });

  it("keeps the New thread button, which selects no thread", () => {
    const { onSelect } = show();
    press("New thread");
    expect(onSelect).toHaveBeenCalledWith(null);
  });

  it("has no agent roster", () => {
    const { container } = show();
    expect(container.querySelector('[aria-label="Agents"]')).toBeNull();
  });
});

describe("the thread list scroll area", () => {
  it("holds the rows and not the header", () => {
    const { container } = show();
    const area = scroll(container);
    expect(area).not.toBeNull();
    expect(within(area).getByText("Build the parser")).toBeTruthy();
    expect(
      within(area).queryByRole("button", { name: "New thread" }),
    ).toBeNull();
    expect(
      within(area).queryByPlaceholderText("Search threads, agents, task ids"),
    ).toBeNull();
    expect(within(area).queryByRole("combobox")).toBeNull();
  });
});

describe("the thread groups", () => {
  it("heads each group that has threads", () => {
    show();
    for (const name of ["Needs you", "Running", "Earlier"]) {
      expect(screen.getByRole("heading", { level: 3, name })).toBeTruthy();
    }
  });

  it("leaves out a group with no threads", () => {
    show([quiet]);
    expect(
      screen.queryByRole("heading", { level: 3, name: "Needs you" }),
    ).toBeNull();
    expect(
      screen.queryByRole("heading", { level: 3, name: "Running" }),
    ).toBeNull();
    expect(
      screen.getByRole("heading", { level: 3, name: "Earlier" }),
    ).toBeTruthy();
  });
});

describe("a thread row", () => {
  it("is a button that selects its thread", () => {
    const { onSelect } = show();
    fireEvent.click(row("Pick a database"));
    expect(onSelect).toHaveBeenCalledWith("t2");
  });

  it("marks the selected thread as the current page", () => {
    show(five, { selected: "t2" });
    expect(row("Pick a database").getAttribute("aria-current")).toBe("page");
    expect(row("Old notes").getAttribute("aria-current")).toBeNull();
  });

  it("shows the plain title and gives the title in its title attribute", () => {
    show([thread({ id: "t9", title: "**Refactor** the `scheduler`" })]);
    expect(screen.getByText("Refactor the scheduler")).toBeTruthy();
    expect(screen.getByTitle("Refactor the scheduler")).toBeTruthy();
  });

  it("shows the cost with two decimals", () => {
    show();
    expect(within(row("Build the parser")).getByText("$1.84")).toBeTruthy();
    expect(within(row("Choose a host")).getByText("$3.20")).toBeTruthy();
  });

  it("shows a dash when the cost is unknown", () => {
    show();
    expect(within(row("Fix the flaky test")).getByText("—")).toBeTruthy();
  });

  it("says who is thinking and for how long on a running thread", () => {
    show();
    expect(
      within(row("Build the parser")).getByText("builder thinking · 40s"),
    ).toBeTruthy();
  });

  it("says who answered last and how long ago on a finished thread", () => {
    show([thread({ id: "t8", title: "Ship it", lastAgent: "researcher" })]);
    expect(
      within(row("Ship it")).getByText(/^researcher · done · /),
    ).toBeTruthy();
  });

  it("says needs you, the header's word, on a thread that waits for the human", () => {
    show();
    expect(
      within(row("Pick a database")).getByText("researcher · needs you · 3h"),
    ).toBeTruthy();
  });

  it("says who failed and how long ago on a failed thread", () => {
    show();
    expect(
      within(row("Fix the flaky test")).getByText("researcher · failed · 3h"),
    ).toBeTruthy();
  });

  it("says no reply yet when no agent answered", () => {
    show();
    expect(within(row("Old notes")).getByText("no reply yet")).toBeTruthy();
  });

  it("shows a Question chip for one open question", () => {
    show();
    expect(within(row("Pick a database")).getByText("Question")).toBeTruthy();
  });

  it("counts the questions in the chip when there are several", () => {
    show();
    expect(within(row("Choose a host")).getByText("2 questions")).toBeTruthy();
  });

  it("shows a Failed chip on a failed thread", () => {
    show();
    expect(within(row("Fix the flaky test")).getByText("Failed")).toBeTruthy();
  });

  it("keeps the retrying mark", () => {
    const retry: Row = {
      type: "message",
      at: ago(HOUR),
      message: {
        id: "m9",
        thread: "t9",
        from: "human",
        to: "architect",
        body: "go",
        kind: "tell",
        hops: 0,
        createdAt: ago(HOUR),
        status: "queued",
        attempts: 1,
      } as StoredMessage,
    };
    show([thread({ id: "t9", title: "Retry me" })], {
      state: { ...initialState, rows: [retry], threadOf: { m9: "t9" } },
    });
    expect(screen.getByText("retrying").className).toContain("tone-warn");
  });
});

describe("filtering the thread list", () => {
  it("shows only the threads that need you", () => {
    show();
    press("Needs you 2");
    expect(
      screen
        .getByRole("button", { name: "Needs you 2" })
        .getAttribute("aria-pressed"),
    ).toBe("true");
    expect(screen.getByText("Pick a database")).toBeTruthy();
    expect(screen.getByText("Choose a host")).toBeTruthy();
    expect(screen.queryByText("Build the parser")).toBeNull();
    expect(screen.queryByText("Fix the flaky test")).toBeNull();
    expect(screen.queryByText("Old notes")).toBeNull();
  });

  it("shows only the running threads", () => {
    show();
    press("Running 1");
    expect(screen.getByText("Build the parser")).toBeTruthy();
    expect(screen.queryByText("Pick a database")).toBeNull();
  });

  it("shows only the failed threads", () => {
    show();
    press("Failed 1");
    expect(screen.getByText("Fix the flaky test")).toBeTruthy();
    expect(screen.queryByText("Old notes")).toBeNull();
  });
});

describe("searching the thread list", () => {
  it("keeps the threads an agent took part in", () => {
    show();
    search("builder");
    expect(screen.getByText("Build the parser")).toBeTruthy();
    expect(screen.getByText("Fix the flaky test")).toBeTruthy();
    expect(screen.queryByText("Pick a database")).toBeNull();
    expect(screen.queryByText("Choose a host")).toBeNull();
    expect(screen.queryByText("Old notes")).toBeNull();
  });

  it("finds a thread by a fragment of its title", () => {
    show();
    search("DATABASE");
    expect(screen.getByText("Pick a database")).toBeTruthy();
    expect(screen.queryByText("Old notes")).toBeNull();
  });

  it("says nothing matches, with the query", () => {
    show();
    search("zzz");
    expect(screen.getByText("No threads match “zzz”.")).toBeTruthy();
  });
});

describe("an empty thread list", () => {
  it("says no failed threads when the Failed filter has none", () => {
    show([running, oneQuestion, twoQuestions, quiet]);
    press("Failed 0");
    expect(
      screen.getByText("No failed threads in the last 30 days."),
    ).toBeTruthy();
  });

  it("goes back to All with Show all threads", () => {
    show([running, oneQuestion, twoQuestions, quiet]);
    press("Failed 0");
    press("Show all threads");
    expect(
      screen
        .getByRole("button", { name: "All 4" })
        .getAttribute("aria-pressed"),
    ).toBe("true");
    expect(screen.getByText("Old notes")).toBeTruthy();
  });

  it("invites the human to start a thread when there are none", () => {
    show([]);
    expect(
      screen.getByText(
        "No threads yet. Send a message to an agent to start one.",
      ),
    ).toBeTruthy();
  });
});

describe("sorting the thread list", () => {
  const titles = [
    "Build the parser",
    "Pick a database",
    "Choose a host",
    "Fix the flaky test",
    "Old notes",
  ];

  it("orders by latest activity at first", () => {
    const { container } = show();
    expect(order(container, titles)).toEqual([
      "Pick a database",
      "Choose a host",
      "Build the parser",
      "Fix the flaky test",
      "Old notes",
    ]);
  });

  it("orders by cost, highest first, inside each group", () => {
    const { container } = show();
    const select = screen.getByRole("combobox", { name: "Sort threads" });
    const cost = within(select).getByRole("option", {
      name: "Cost",
    }) as HTMLOptionElement;
    fireEvent.change(select, { target: { value: cost.value } });
    expect(order(container, titles)).toEqual([
      "Choose a host",
      "Pick a database",
      "Build the parser",
      "Old notes",
      "Fix the flaky test",
    ]);
  });
});

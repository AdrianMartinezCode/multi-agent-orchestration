// @vitest-environment jsdom
import {
  cleanup,
  fireEvent,
  render,
  screen,
  within,
} from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { ChatItem } from "../src/chat.ts";
import { NeedsYouBanner } from "../src/components/NeedsYouBanner.tsx";
import { ThreadHeader } from "../src/components/ThreadHeader.tsx";
import { Transcript } from "../src/components/Transcript.tsx";
import { initialState, type UiState } from "../src/model.ts";
import type { Question, StoredMessage } from "../src/wire.ts";

afterEach(cleanup);

const message = (id: number, from: string, to: string): StoredMessage => ({
  id: `m${id}`,
  thread: "t1",
  from,
  to,
  kind: "tell",
  body: `body ${id}`,
  hops: 1,
  createdAt: `2026-12-01T10:00:0${id}.000Z`,
  status: "done",
  attempts: 1,
});
const link = (id: number, from: string, to: string): ChatItem => {
  const m = message(id, from, to);
  return {
    key: id,
    kind: "link",
    row: { type: "message", at: m.createdAt, message: m },
    pair: { a: from, b: to },
  };
};
const said = (id: number, from = "human", to = "lead"): ChatItem => {
  const m = message(id, from, to);
  return {
    key: id,
    kind: "row",
    row: { type: "message", at: m.createdAt, message: m },
  };
};
const tool = (id: number, name: string, at: string): ChatItem => ({
  key: id,
  kind: "row",
  row: {
    type: "audit",
    at,
    entry: {
      agent: "builder",
      action: `tool:${name}`,
      args: { command: `${name} x` },
      decision: "allow",
      rule: "claude_tools/1",
      messageId: "m1",
    },
  },
});

const state: UiState = { ...initialState, selected: "t1" };
const show = (items: ChatItem[]) =>
  render(<Transcript state={state} items={items} onOpen={() => {}} />);

describe("handoffs in the transcript", () => {
  it("shows six consecutive handoffs as one line that opens on click", () => {
    const items = [1, 2, 3, 4, 5, 6].map((n) =>
      link(n, "ui-lead", `agent${n}`),
    );
    const { container } = show(items);
    const toggle = screen.getByRole("button", { name: /6 handoffs/ });
    expect(toggle.getAttribute("aria-expanded")).toBe("false");
    expect(container.querySelectorAll(".hop")).toHaveLength(0);
    fireEvent.click(toggle);
    expect(toggle.getAttribute("aria-expanded")).toBe("true");
    expect(container.querySelectorAll(".hop")).toHaveLength(6);
    fireEvent.click(toggle);
    expect(container.querySelectorAll(".hop")).toHaveLength(0);
  });

  it("keeps a single handoff as its own row", () => {
    const { container } = show([link(1, "ui-lead", "designer")]);
    expect(container.querySelectorAll(".hop")).toHaveLength(1);
    expect(screen.queryByRole("button", { name: /handoff/ })).toBeNull();
  });
});

describe("tool groups in the transcript", () => {
  it("start collapsed and say what was used and for how long", () => {
    const items = [
      tool(1, "Read", "2026-12-01T10:00:00.000Z"),
      tool(2, "Read", "2026-12-01T10:00:20.000Z"),
      tool(3, "Bash", "2026-12-01T10:00:40.000Z"),
      tool(4, "Read", "2026-12-01T10:01:12.000Z"),
    ];
    const { container } = show(items);
    const group = container.querySelector(
      "details.tools",
    ) as HTMLDetailsElement;
    expect(group.open).toBe(false);
    const summary = group.querySelector("summary") as HTMLElement;
    expect(summary.textContent).toContain("Used 4 tools");
    expect(summary.textContent).toContain("Read ×3 · Bash ×1");
    expect(summary.textContent).toContain("1m 12s");
  });
});

describe("Jump to latest", () => {
  const scrolled = (box: HTMLElement) => {
    Object.defineProperty(box, "scrollHeight", {
      configurable: true,
      value: 1000,
    });
    Object.defineProperty(box, "clientHeight", {
      configurable: true,
      value: 300,
    });
    box.scrollTop = 0;
    fireEvent.scroll(box);
  };

  it("shows how many rows arrived while scrolled up, and scrolls down on click", () => {
    const { rerender } = show([said(1), said(2)]);
    const box = screen.getByRole("log", { name: "Conversation" });
    expect(screen.queryByRole("button", { name: /Jump to latest/ })).toBeNull();
    scrolled(box);
    rerender(
      <Transcript
        state={state}
        items={[said(1), said(2), said(3), said(4)]}
        onOpen={() => {}}
      />,
    );
    const jump = screen.getByRole("button", { name: "2 new · Jump to latest" });
    fireEvent.click(jump);
    expect(box.scrollTop).toBe(1000);
    expect(screen.queryByRole("button", { name: /Jump to latest/ })).toBeNull();
  });

  it("stays away when the reader is at the bottom", () => {
    const { rerender } = show([said(1)]);
    rerender(
      <Transcript state={state} items={[said(1), said(2)]} onOpen={() => {}} />,
    );
    expect(screen.queryByRole("button", { name: /Jump to latest/ })).toBeNull();
  });
});

const question = (id: string, agent: string, text: string): Question => ({
  id,
  agent,
  thread: "t1",
  messageId: "m1",
  question: text,
  options: ["Yes", "No"],
  multiple: false,
  status: "pending",
  createdAt: "2026-12-01T10:00:00.000Z",
});

describe("NeedsYouBanner", () => {
  it("names who asks and the question on one line; Answer goes to its card", () => {
    const q = question("q1", "ui-lead", "Which **palette** do you want?\nMore");
    const withQuestion: UiState = { ...state, questions: [q] };
    render(
      <>
        <NeedsYouBanner questions={[q]} />
        <Transcript
          state={withQuestion}
          items={[said(1)]}
          onOpen={() => {}}
          onAnswer={() => {}}
        />
      </>,
    );
    const banner = screen.getByRole("region", {
      name: "Waiting for your answer",
    });
    expect(banner.textContent).toContain("ui-lead asks you:");
    expect(banner.textContent).toContain("Which palette do you want?");
    expect(banner.textContent).not.toContain("More");
    fireEvent.click(within(banner).getByRole("button", { name: "Answer" }));
    const card = screen.getByRole("region", { name: "answer q1 from ui-lead" });
    expect(document.activeElement).toBe(card);
  });

  it("says how many more questions are open", () => {
    render(
      <NeedsYouBanner
        questions={[question("q1", "a", "First?"), question("q2", "b", "Two?")]}
      />,
    );
    expect(screen.getByText("+1 more")).toBeTruthy();
    expect(screen.getByText("First?")).toBeTruthy();
  });

  it("renders nothing without an open question", () => {
    const { container } = render(<NeedsYouBanner questions={[]} />);
    expect(container.textContent).toBe("");
  });
});

describe("ThreadHeader", () => {
  const info = {
    state: "running",
    activeAgents: ["ux-evaluator"],
    costUsd: 1.84,
    budgetUsd: 4,
    messages: 42,
    // Today, so the time reads as a clock.
    startedAt: new Date(new Date().setHours(13, 2, 11, 0)).toISOString(),
  };
  const header = (extra: Record<string, unknown> = {}) =>
    render(
      <ThreadHeader
        thread="t1"
        title="Redesign the page"
        agents={[]}
        flowOpen={false}
        onFlow={() => {}}
        info={info}
        {...extra}
      />,
    );

  it("shows state, the active agent, cost against budget, messages and start", () => {
    const { container } = header();
    const line = container.querySelector(".thread-facts") as HTMLElement;
    expect(line.textContent).toContain("thinking");
    expect(line.textContent).toContain("ux-evaluator thinking");
    expect(line.textContent).toContain("$1.84 of $4.00");
    expect(line.textContent).toContain("42 messages");
    expect(line.textContent).toMatch(/started .*13:02:11/);
  });

  it("shows just the cost without a budget, and nothing for no cost", () => {
    const { container, unmount } = header({
      info: { ...info, budgetUsd: undefined },
    });
    expect(container.textContent).toContain("$1.84");
    expect(container.textContent).not.toContain(" of $");
    unmount();
    const none = header({
      info: { ...info, costUsd: undefined, budgetUsd: undefined },
    });
    expect(none.container.textContent).not.toContain("$");
  });

  it("has a back button when it is given a way back, and Stop", () => {
    const onBack = vi.fn();
    const onStop = vi.fn();
    header({ onBack, onStop });
    fireEvent.click(screen.getByRole("button", { name: "Back to threads" }));
    expect(onBack).toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Stop" }));
    expect(onStop).toHaveBeenCalled();
  });

  it("has no back button on a wide screen", () => {
    header();
    expect(
      screen.queryByRole("button", { name: "Back to threads" }),
    ).toBeNull();
  });

  it("hides and shows the details pane", () => {
    const onHide = vi.fn();
    header({ detailsHidden: false, onHideDetails: onHide });
    const btn = screen.getByRole("button", { name: "Hide details" });
    fireEvent.click(btn);
    expect(onHide).toHaveBeenCalled();
  });
});

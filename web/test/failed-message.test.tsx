// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { FailedMessage } from "../src/components/FailedMessage.tsx";
import { initialState, type Row, type UiState } from "../src/model.ts";
import type { StoredMessage } from "../src/wire.ts";

afterEach(cleanup);

const msg = (over: Partial<StoredMessage> = {}) =>
  ({
    id: "m1",
    thread: "t1",
    from: "human",
    to: "architect",
    body: "Write a spec",
    status: "failed",
    attempts: 3,
    lastError: "max attempts reached",
    ...over,
  }) as StoredMessage;

describe("FailedMessage", () => {
  it("offers Retry for a human message and passes the message back", () => {
    const onRetry = vi.fn();
    const m = msg();
    render(<FailedMessage m={m} state={initialState} onRetry={onRetry} />);
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(onRetry).toHaveBeenCalledWith(m);
  });

  it("lists each attempt's stored reason after a reload", () => {
    const m = msg({ attemptErrors: ["API overloaded (529)", "rate limited"] });
    render(<FailedMessage m={m} state={initialState} />);
    const list = screen.getByRole("list", { name: "Attempts" });
    expect(list.textContent).toContain("1 · API overloaded (529)");
    expect(list.textContent).toContain("2 · rate limited");
  });

  it("draws Retry as a bordered secondary button", () => {
    render(<FailedMessage m={msg()} state={initialState} onRetry={() => {}} />);
    expect(screen.getByRole("button", { name: "Retry" }).className).toContain(
      "secondary",
    );
  });

  describe("with a later message", () => {
    const row = (m: StoredMessage, at: string): Row => ({
      type: "message",
      at,
      message: m,
    });
    const failed = msg();
    const stateWith = (...later: StoredMessage[]): UiState => ({
      ...initialState,
      rows: [
        row(failed, "2026-12-01T10:00:00.000Z"),
        ...later.map((m, i) => row(m, `2026-12-01T10:01:0${i}.000Z`)),
      ],
    });
    const show = (state: UiState) =>
      render(<FailedMessage m={failed} state={state} onRetry={() => {}} />);

    it("hides Retry on the old failure but keeps the card", () => {
      const { container } = show(stateWith(msg({ id: "m2", status: "done" })));
      expect(container.querySelector(".failure-card")).toBeTruthy();
      expect(screen.queryByRole("button", { name: "Retry" })).toBeNull();
    });

    it("still offers Retry when the failure is the latest message", () => {
      show(stateWith());
      expect(screen.getByRole("button", { name: "Retry" })).toBeTruthy();
    });

    it("still offers Retry when only an earlier message was resent", () => {
      const state: UiState = {
        ...initialState,
        rows: [
          row(msg({ id: "m0", status: "done" }), "2026-12-01T09:59:00.000Z"),
          row(failed, "2026-12-01T10:00:00.000Z"),
        ],
      };
      show(state);
      expect(screen.getByRole("button", { name: "Retry" })).toBeTruthy();
    });

    it("keeps Retry when the later message goes to another agent", () => {
      show(stateWith(msg({ id: "m2", to: "reviewer", status: "done" })));
      expect(screen.getByRole("button", { name: "Retry" })).toBeTruthy();
    });

    it("keeps Retry when the later message is in another thread", () => {
      show(stateWith(msg({ id: "m2", thread: "t2", status: "done" })));
      expect(screen.getByRole("button", { name: "Retry" })).toBeTruthy();
    });

    it("keeps Retry when the later message is from someone else", () => {
      show(stateWith(msg({ id: "m2", from: "lead", status: "done" })));
      expect(screen.getByRole("button", { name: "Retry" })).toBeTruthy();
    });
  });

  it("offers no Retry for a message an agent sent", () => {
    render(
      <FailedMessage
        m={msg({ from: "lead" })}
        state={initialState}
        onRetry={() => {}}
      />,
    );
    expect(screen.queryByRole("button", { name: "Retry" })).toBeNull();
    expect(screen.getByText("architect stopped after 3 attempts")).toBeTruthy();
  });

  it("keeps your own cancel a plain grey line, with no card", () => {
    const { container } = render(
      <FailedMessage
        m={msg({ lastError: "cancelled by the human" })}
        state={initialState}
        onRetry={() => {}}
      />,
    );
    expect(container.querySelector(".line.cancelled")).toBeTruthy();
    expect(container.querySelector(".failure-card")).toBeNull();
  });

  it("renders nothing for a message that did not fail", () => {
    const { container } = render(
      <FailedMessage m={msg({ status: "done" })} state={initialState} />,
    );
    expect(container.textContent).toBe("");
  });
});

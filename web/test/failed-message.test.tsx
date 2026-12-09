// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { FailedMessage } from "../src/components/FailedMessage.tsx";
import { initialState } from "../src/model.ts";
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

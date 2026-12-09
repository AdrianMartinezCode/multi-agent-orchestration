// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { FailureCard } from "../src/components/FailureCard.tsx";

afterEach(cleanup);

describe("FailureCard", () => {
  const base = {
    agent: "architect",
    attempts: 3,
    error: "max attempts reached",
    chain: [
      { n: 1, reason: "API overloaded (529)" },
      { n: 2, reason: "rate limited (429)" },
    ],
    model: "groq-llama > local",
  };

  it("says who stopped after how many attempts, and lists each attempt", () => {
    render(<FailureCard {...base} onRetry={() => {}} />);
    expect(screen.getByText("architect stopped after 3 attempts")).toBeTruthy();
    const list = screen.getByRole("list", { name: "Attempts" });
    expect(list.textContent).toContain("1 · API overloaded (529)");
    expect(list.textContent).toContain("2 · rate limited (429)");
    expect(screen.getByText(/groq-llama > local/)).toBeTruthy();
  });

  it("falls back to the stored error when no attempt was seen", () => {
    render(
      <FailureCard
        {...base}
        error="API overloaded (529)"
        chain={[]}
        onRetry={() => {}}
      />,
    );
    expect(screen.getByText("Last error: API overloaded (529)")).toBeTruthy();
  });

  it("leaves out the 'max attempts reached' error when no attempt was seen", () => {
    render(<FailureCard {...base} chain={[]} onRetry={() => {}} />);
    expect(screen.queryByText(/Last error/)).toBeNull();
    expect(screen.queryByText(/max attempts reached/)).toBeNull();
    expect(screen.getByText("architect stopped after 3 attempts")).toBeTruthy();
  });

  it("retries with one click, and offers no model override", () => {
    const onRetry = vi.fn();
    render(<FailureCard {...base} onRetry={onRetry} />);
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(onRetry).toHaveBeenCalledOnce();
    expect(screen.queryByText(/another model/)).toBeNull();
  });
});

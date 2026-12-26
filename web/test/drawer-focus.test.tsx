// @vitest-environment jsdom
// A drawer whose owner renders again keeps the focus where the human put it.
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Drawer } from "../src/components/Drawer.tsx";

afterEach(cleanup);

const drawer = (onClose: () => void) => (
  <Drawer title="Planner" onClose={() => onClose()}>
    <input aria-label="note" />
  </Drawer>
);

describe("Drawer", () => {
  it("keeps focus in its input on a new onClose, and Escape calls the newest", () => {
    const first = vi.fn();
    const newest = vi.fn();
    const { rerender } = render(drawer(first));
    const input = screen.getByRole("textbox", { name: "note" });
    input.focus();
    rerender(drawer(newest));
    expect(document.activeElement).toBe(input);
    fireEvent.keyDown(input, { key: "Escape" });
    expect(newest).toHaveBeenCalledTimes(1);
    expect(first).not.toHaveBeenCalled();
  });
});

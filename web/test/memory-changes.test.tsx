// @vitest-environment jsdom
// Pending changes outside sessions proposed (ADR 0169): shown above the cards,
// each applied only by its own Confirm.
import {
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { api } from "../src/api.ts";
import { MemoryChanges } from "../src/components/MemoryChanges.tsx";
import type { MemoryChange } from "../src/memory-types.ts";

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

const change = (over: Partial<MemoryChange>): MemoryChange => ({
  id: "mc_1",
  agent: "builder",
  scope: "role",
  projectKey: null,
  topic: "style",
  noteId: "n_1",
  op: "edit",
  oldText: "Short",
  newText: "Brief",
  proposedBy: "external:term",
  proposedAt: "2026-12-20T00:00:00.000Z",
  status: "pending",
  decidedBy: null,
  decidedAt: null,
  reason: null,
  ...over,
});

/** The reload no longer lists a stale change. */
function ReloadsToNothing() {
  const [changes, setChanges] = useState([change({})]);
  return <MemoryChanges changes={changes} onDone={() => setChanges([])} />;
}

describe("MemoryChanges", () => {
  it("shows nothing without changes", () => {
    const { container } = render(
      <MemoryChanges changes={[]} onDone={() => {}} />,
    );
    expect(container.textContent).toBe("");
  });

  it("shows old and new text, or a delete", () => {
    render(
      <MemoryChanges
        changes={[
          change({}),
          change({ id: "mc_2", op: "delete", newText: null }),
        ]}
        onDone={() => {}}
      />,
    );
    expect(
      screen.getByRole("heading", { name: "Pending changes" }),
    ).toBeTruthy();
    expect(screen.getByText("Brief", { exact: false })).toBeTruthy();
    expect(screen.getByText("Delete this note")).toBeTruthy();
    expect(screen.getAllByRole("button", { name: "Confirm" })).toHaveLength(2);
  });

  it("confirms exactly the change whose button was clicked, then reloads", async () => {
    const confirm = vi
      .spyOn(api, "confirmMemoryChange")
      .mockResolvedValue(change({ status: "applied" }));
    const onDone = vi.fn();
    render(
      <MemoryChanges
        changes={[change({}), change({ id: "mc_2" })]}
        onDone={onDone}
      />,
    );
    fireEvent.click(
      screen.getAllByRole("button", { name: "Confirm" })[1] as HTMLElement,
    );
    await waitFor(() => expect(onDone).toHaveBeenCalled());
    expect(confirm).toHaveBeenCalledWith("mc_2");
  });

  it("keeps a stale change on show, not applied, until dismissed", async () => {
    vi.spyOn(api, "confirmMemoryChange").mockRejectedValue(
      new Error(
        "change mc_1 is stale: the note changed since the proposal; the note was not changed",
      ),
    );
    render(<ReloadsToNothing />);
    fireEvent.click(screen.getByRole("button", { name: "Confirm" }));
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toMatch(/not applied/i);
    expect(alert.textContent).toContain("the note changed since the proposal");
    expect(screen.getByText("builder")).toBeTruthy();
    expect(screen.getByText("Short", { exact: false })).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Confirm" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Reject" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Dismiss" }));
    expect(screen.queryByText("Short", { exact: false })).toBeNull();
  });

  it("rejects, and shows a refused confirm", async () => {
    const reject = vi
      .spyOn(api, "rejectMemoryChange")
      .mockResolvedValue(change({ status: "rejected" }));
    vi.spyOn(api, "confirmMemoryChange").mockRejectedValue(
      new Error("change mc_1 is stale"),
    );
    const onDone = vi.fn();
    render(<MemoryChanges changes={[change({})]} onDone={onDone} />);
    fireEvent.click(screen.getByRole("button", { name: "Confirm" }));
    expect((await screen.findByRole("alert")).textContent).toContain("stale");
    fireEvent.click(screen.getByRole("button", { name: "Reject" }));
    await waitFor(() => expect(reject).toHaveBeenCalledWith("mc_1"));
  });
});

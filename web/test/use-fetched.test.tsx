// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { RefreshContext, useFetched } from "../src/hooks/useFetched.ts";

afterEach(cleanup);

function Probe({
  load,
  id,
}: {
  load: (() => Promise<string>) | null;
  id: string;
}) {
  const { data, error } = useFetched(load, id);
  return (
    <p>
      {data ?? "none"}|{error || "ok"}
    </p>
  );
}

const shown = () => screen.getByText(/\|/).textContent;

describe("useFetched", () => {
  it("fetches again when the shared refresh signal bumps, not otherwise", async () => {
    const load = vi.fn(async () => "a");
    const view = render(
      <RefreshContext.Provider value={0}>
        <Probe load={load} id="x" />
      </RefreshContext.Provider>,
    );
    await waitFor(() => expect(shown()).toBe("a|ok"));
    view.rerender(
      <RefreshContext.Provider value={0}>
        <Probe load={load} id="x" />
      </RefreshContext.Provider>,
    );
    expect(load).toHaveBeenCalledTimes(1);
    view.rerender(
      <RefreshContext.Provider value={1}>
        <Probe load={load} id="x" />
      </RefreshContext.Provider>,
    );
    await waitFor(() => expect(load).toHaveBeenCalledTimes(2));
  });

  it("fetches again when the key changes", async () => {
    const load = vi.fn(async () => "a");
    const view = render(<Probe load={load} id="x" />);
    await waitFor(() => expect(shown()).toBe("a|ok"));
    view.rerender(<Probe load={load} id="y" />);
    await waitFor(() => expect(load).toHaveBeenCalledTimes(2));
  });

  it("keeps the data on screen and reports the error when a fetch fails", async () => {
    let fail = false;
    const load = async () => {
      if (fail) throw new Error("gone");
      return "a";
    };
    const view = render(
      <RefreshContext.Provider value={0}>
        <Probe load={load} id="x" />
      </RefreshContext.Provider>,
    );
    await waitFor(() => expect(shown()).toBe("a|ok"));
    fail = true;
    view.rerender(
      <RefreshContext.Provider value={1}>
        <Probe load={load} id="x" />
      </RefreshContext.Provider>,
    );
    await waitFor(() => expect(shown()).toBe("a|gone"));
  });

  it("fetches nothing without a loader", () => {
    render(<Probe load={null} id="x" />);
    expect(shown()).toBe("none|ok");
  });
});

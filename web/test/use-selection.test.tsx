// @vitest-environment jsdom
import { renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { useSelection } from "../src/hooks/useSelection.ts";
import type { UiState } from "../src/model.ts";
import type { Route } from "../src/route.ts";

afterEach(() => window.history.replaceState(null, "", "/"));

/** Runs the hook with `route` as its (maybe stale) route and the address at `path`. */
function run(path: string, route: Route, selected: string | null) {
  window.history.replaceState(null, "", path);
  const navigate = vi.fn();
  renderHook(() =>
    useSelection({
      state: { selected } as UiState,
      dispatch: vi.fn(),
      route,
      navigate,
      onChange: vi.fn(),
    }),
  );
  return navigate;
}

describe("useSelection", () => {
  it("sends the bare thread list on to the selected thread", () => {
    const navigate = run("/", { view: "threads", id: null }, "t1");
    expect(navigate).toHaveBeenCalledWith(
      { view: "threads", id: "t1" },
      { replace: true },
    );
  });

  it("does the same from /threads", () => {
    const navigate = run("/threads", { view: "threads", id: null }, "t1");
    expect(navigate).toHaveBeenCalledTimes(1);
  });

  it("does not pull the page back when the address has already moved on", () => {
    // A click pushed /db, but React runs the effect with the route it rendered
    // before the click.
    const navigate = run("/db", { view: "threads", id: null }, "t1");
    expect(navigate).not.toHaveBeenCalled();
  });
});

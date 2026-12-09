import { type Dispatch, useCallback, useEffect } from "react";
import type { Action, UiState } from "../model.ts";
import type { Route } from "../route.ts";

type Navigate = (route: Route, opts?: { replace?: boolean }) => void;

/**
 * The selected thread and the address agree: a click goes into the address,
 * and the address wins on load, Back and reload (ADR 0112). `onChange` runs
 * when the thread changes, to drop what belonged to the old one.
 */
export function useSelection(d: {
  state: UiState;
  dispatch: Dispatch<Action>;
  route: Route;
  navigate: Navigate;
  onChange: () => void;
  /** On a phone `/threads` is the list: it is not sent on to the selected thread. */
  narrow?: boolean;
}) {
  const { state, dispatch, route, navigate, onChange, narrow = false } = d;
  const view = route.view;
  const select = useCallback(
    (thread: string | null) => {
      if (thread !== state.selected) onChange();
      dispatch({ type: "select", thread });
      navigate({ view: "threads", id: thread });
    },
    [state.selected, dispatch, navigate, onChange],
  );
  useEffect(() => {
    if (view !== "threads") return;
    if (route.id !== null && route.id !== state.selected) {
      onChange();
      dispatch({ type: "select", thread: route.id });
    } else if (route.id === null && state.selected !== null && !narrow) {
      navigate({ view: "threads", id: state.selected }, { replace: true });
    }
  }, [view, route.id, state.selected, dispatch, navigate, onChange, narrow]);
  return select;
}

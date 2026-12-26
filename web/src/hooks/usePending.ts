import { useCallback, useRef, useState } from "react";

/** One post at a time: while it runs the buttons are off and a repeat does nothing. */
export function usePending() {
  const running = useRef(false);
  const [busy, setBusy] = useState(false);
  const run = useCallback(async (post: () => unknown) => {
    if (running.current) return;
    const posted = post();
    // Nothing to wait for: a callback that returns no promise locks nothing.
    if (!(posted instanceof Promise)) return;
    running.current = true;
    setBusy(true);
    try {
      await posted;
    } finally {
      running.current = false;
      setBusy(false);
    }
  }, []);
  return [busy, run] as const;
}

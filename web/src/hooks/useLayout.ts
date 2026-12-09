import { useCallback, useEffect, useState } from "react";

/** Which panels are open: Needs you, the details panel and the rail drawer. */
export function useLayout() {
  const [needsOpen, setNeedsOpen] = useState(false);
  // Below 1100 px the details panel is a drawer (ADR 0060).
  const [flowOpen, setFlowOpen] = useState(false);
  // Below 700 px the rail is a drawer from the left (ADR 0107).
  const [railOpen, setRailOpen] = useState(false);
  const closeRail = useCallback(() => setRailOpen(false), []);
  const closeNeeds = useCallback(() => setNeedsOpen(false), []);
  useEffect(() => {
    const wide = window.matchMedia?.("(min-width: 700px)");
    if (!wide) return;
    const onChange = () => wide.matches && setRailOpen(false);
    wide.addEventListener("change", onChange);
    return () => wide.removeEventListener("change", onChange);
  }, []);
  return {
    needsOpen,
    setNeedsOpen,
    closeNeeds,
    flowOpen,
    setFlowOpen,
    railOpen,
    setRailOpen,
    closeRail,
  };
}

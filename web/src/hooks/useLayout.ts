import { useCallback, useEffect, useState } from "react";

const PHONE = "(max-width: 699px)";

/** Which panels are open: Needs you, the details panel, the rail and menu drawers. */
export function useLayout() {
  const [needsOpen, setNeedsOpen] = useState(false);
  // Below 1100 px the details panel is a drawer (ADR 0060).
  const [flowOpen, setFlowOpen] = useState(false);
  // Below 700 px the rail is a drawer from the left (ADR 0107).
  const [railOpen, setRailOpen] = useState(false);
  const closeRail = useCallback(() => setRailOpen(false), []);
  const closeNeeds = useCallback(() => setNeedsOpen(false), []);
  // Below 700 px the nav is a menu in a drawer, opened from the top bar.
  const [menuOpen, setMenuOpen] = useState(false);
  const closeMenu = useCallback(() => setMenuOpen(false), []);
  const [narrow, setNarrow] = useState(
    () => window.matchMedia?.(PHONE).matches ?? false,
  );
  useEffect(() => {
    const phone = window.matchMedia?.(PHONE);
    if (!phone) return;
    const onChange = () => {
      setNarrow(phone.matches);
      if (!phone.matches) {
        setRailOpen(false);
        setMenuOpen(false);
      }
    };
    onChange();
    phone.addEventListener("change", onChange);
    return () => phone.removeEventListener("change", onChange);
  }, []);
  return {
    narrow,
    menuOpen,
    setMenuOpen,
    closeMenu,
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

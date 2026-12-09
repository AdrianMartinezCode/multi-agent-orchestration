import { useCallback, useEffect, useState } from "react";

const PHONE = "(max-width: 699px)";

/** Which panels are open: Needs you, the details panel, the menu drawer. */
export function useLayout() {
  const [needsOpen, setNeedsOpen] = useState(false);
  // Below 1100 px the details panel is a drawer (ADR 0060).
  const [flowOpen, setFlowOpen] = useState(false);
  // From 1100 px it is a column, which the header's button can hide.
  const [detailsHidden, setDetailsHidden] = useState(false);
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
      if (!phone.matches) setMenuOpen(false);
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
    detailsHidden,
    setDetailsHidden,
  };
}

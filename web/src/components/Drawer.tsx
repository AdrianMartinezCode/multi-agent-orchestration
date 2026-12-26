import { type ReactNode, useEffect, useLayoutEffect, useRef } from "react";

type Props = {
  title: string;
  /** The dialog's accessible name; the title by default. */
  label?: string;
  /** Which edge it slides from: the right by default, the left for the rail on phones. */
  side?: "left" | "right";
  onClose: () => void;
  /** Before the title and after it in the head: an avatar, an origin chip. */
  before?: ReactNode;
  after?: ReactNode;
  /** A tab list for a second row of the head; the body scrolls under it. */
  tabs?: ReactNode;
  /** Names what the body shows; each one keeps its own scroll position while the drawer is open. */
  scrollKey?: string;
  children: ReactNode;
};

const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), summary, [tabindex]:not([tabindex="-1"])';

/**
 * A panel over the page from the right (ADR 0060), or from the left for the
 * rail on phones (ADR 0107): Escape or the close button closes it, a click on
 * the shade too; focus moves in, Tab stays inside, and focus goes back after.
 */
export function Drawer({
  title,
  label,
  side = "right",
  onClose,
  before,
  after,
  tabs,
  scrollKey,
  children,
}: Props) {
  const box = useRef<HTMLDivElement>(null);
  const body = useRef<HTMLDivElement>(null);
  const scrolls = useRef(new Map<string, number>());
  const shown = useRef(scrollKey);
  // A change of tab saves where the old one was scrolled and restores the new one's place.
  useLayoutEffect(() => {
    const el = body.current;
    if (!el || scrollKey === shown.current) return;
    scrolls.current.set(shown.current ?? "", el.scrollTop);
    shown.current = scrollKey;
    el.scrollTop = scrolls.current.get(scrollKey ?? "") ?? 0;
  }, [scrollKey]);
  // A caller may pass a new function on every render; that must not move focus.
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    // Tab and Shift+Tab cycle inside the drawer: it is modal (ADR 0107).
    const keepFocusInside = (e: KeyboardEvent) => {
      const items = [
        ...(box.current?.querySelectorAll<HTMLElement>(FOCUSABLE) ?? []),
      ];
      const first = items[0];
      const last = items.at(-1);
      if (!first || !last) return;
      const at = document.activeElement;
      if (e.shiftKey && (at === first || at === box.current)) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && at === last) {
        e.preventDefault();
        first.focus();
      }
    };
    const before = document.activeElement as HTMLElement | null;
    box.current?.focus();
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") close.current();
      if (e.key === "Tab") keepFocusInside(e);
    };
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
      before?.focus?.();
    };
  }, []);
  return (
    <div className={`overlay ${side}`}>
      <button
        type="button"
        className="shade"
        aria-label="Close"
        tabIndex={-1}
        onClick={onClose}
      />
      <div
        className="drawer"
        role="dialog"
        aria-modal="true"
        aria-label={label ?? title}
        ref={box}
        tabIndex={-1}
      >
        {tabs ? (
          <div className="drawer-head with-tabs">
            <div className="drawer-title-row">
              {before}
              {/* Focusable: where focus rests when the body has nothing left. */}
              <h2 tabIndex={-1}>{title}</h2>
              {after}
              <button type="button" className="btn ghost sm" onClick={onClose}>
                Close
              </button>
            </div>
            {tabs}
          </div>
        ) : (
          <div className="drawer-head">
            {before}
            <h2 tabIndex={-1}>{title}</h2>
            {after}
            <button type="button" className="btn ghost sm" onClick={onClose}>
              Close
            </button>
          </div>
        )}
        <div className="drawer-body" ref={body}>
          {children}
        </div>
      </div>
    </div>
  );
}

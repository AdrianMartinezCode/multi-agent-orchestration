import { type ReactNode, useEffect, useRef } from "react";

type Props = {
  title: string;
  /** The dialog's accessible name; the title by default. */
  label?: string;
  onClose: () => void;
  children: ReactNode;
};

/**
 * A panel over the page from the right (ADR 0060): Escape or the close button
 * closes it, a click on the shade too; focus moves in and goes back after.
 */
export function Drawer({ title, label, onClose, children }: Props) {
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    box.current?.focus();
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("keydown", onKey);
      before?.focus?.();
    };
  }, [onClose]);
  return (
    <div className="overlay">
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
        <div className="drawer-head">
          <h2>{title}</h2>
          <button type="button" className="btn ghost sm" onClick={onClose}>
            Close
          </button>
        </div>
        <div className="drawer-body">{children}</div>
      </div>
    </div>
  );
}

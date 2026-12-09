import { needsLabel } from "./Nav.tsx";
import { Icon } from "./ui.tsx";

type Props = {
  /** The section's name, in full. */
  title: string;
  waiting: number;
  menuOpen: boolean;
  onMenu: () => void;
  onNeedsYou: () => void;
};

/** Below 700 px: the menu button, the section's name and what needs the human (ADR 0107). */
export function MobileBar({
  title,
  waiting,
  menuOpen,
  onMenu,
  onNeedsYou,
}: Props) {
  return (
    <header className="topbar">
      <button
        type="button"
        className="btn ghost menu-btn"
        aria-label="Menu"
        aria-expanded={menuOpen}
        onClick={onMenu}
      >
        <Icon.Menu size={20} />
      </button>
      <h1 title={title}>{title}</h1>
      {waiting > 0 && (
        <button type="button" className="needs-pill on" onClick={onNeedsYou}>
          <span className="needs-text">{needsLabel(waiting)}</span>
        </button>
      )}
    </header>
  );
}

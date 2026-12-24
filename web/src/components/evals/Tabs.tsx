import { type KeyboardEvent, useEffect, useRef } from "react";

export type TabDef = {
  id: string;
  label: string;
  /** A muted number after the label: what is in the tab. */
  count?: number | string | undefined;
  /** A filled pill that asks to be looked at: `text` is shown, `label` is read out. */
  alert?: { text: string; label: string } | undefined;
};

type Props = {
  /** The tablist's accessible name. */
  label: string;
  tabs: TabDef[];
  selected: string;
  onSelect: (id: string) => void;
  /** Prefix of the tab and panel ids; two tab lists on one page need different ones. */
  idBase?: string;
  className?: string;
};

/** The ids a tab and its panel share, so a panel can name its tab. */
export const tabIds = (base: string, id: string) => ({
  tab: `${base}-tab-${id}`,
  panel: `${base}-panel-${id}`,
});

/**
 * A tab list in the ARIA tab pattern: ← → move (and wrap), Home and End jump,
 * one tab stays in the tab order. Moving selects: the panels are cheap.
 */
export function Tabs({
  label,
  tabs,
  selected,
  onSelect,
  idBase = "tabs",
  className,
}: Props) {
  const list = useRef<HTMLDivElement>(null);
  const moved = useRef(false);
  // Focus follows a key press, not the first render or a click elsewhere.
  useEffect(() => {
    if (!moved.current) return;
    moved.current = false;
    list.current
      ?.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]')
      ?.focus();
  });
  // A narrow list scrolls sideways: keep the selected tab in view.
  // biome-ignore lint/correctness/useExhaustiveDependencies: selected is the trigger
  useEffect(() => {
    list.current
      ?.querySelector<HTMLElement>('[role="tab"][aria-selected="true"]')
      ?.scrollIntoView?.({ block: "nearest", inline: "nearest" });
  }, [selected]);
  const at = Math.max(
    0,
    tabs.findIndex((t) => t.id === selected),
  );
  const onKey = (e: KeyboardEvent) => {
    const last = tabs.length - 1;
    const next =
      e.key === "ArrowRight"
        ? at === last
          ? 0
          : at + 1
        : e.key === "ArrowLeft"
          ? at === 0
            ? last
            : at - 1
          : e.key === "Home"
            ? 0
            : e.key === "End"
              ? last
              : null;
    const to = next === null ? undefined : tabs[next];
    if (!to) return;
    e.preventDefault();
    moved.current = true;
    onSelect(to.id);
  };
  return (
    <div
      ref={list}
      className={`tabs${className ? ` ${className}` : ""}`}
      role="tablist"
      aria-label={label}
      tabIndex={-1}
      onKeyDown={onKey}
    >
      {tabs.map((t, i) => (
        <button
          key={t.id}
          type="button"
          role="tab"
          id={tabIds(idBase, t.id).tab}
          aria-selected={i === at}
          aria-controls={tabIds(idBase, t.id).panel}
          tabIndex={i === at ? 0 : -1}
          className={`tab${i === at ? " selected" : ""}`}
          onClick={() => onSelect(t.id)}
        >
          <span>{t.label}</span>
          {t.count !== undefined && <span className="count">{t.count}</span>}
          {t.alert && (
            <span
              className="count ev-tab-alert"
              role="img"
              aria-label={t.alert.label}
            >
              {t.alert.text}
            </span>
          )}
        </button>
      ))}
    </div>
  );
}

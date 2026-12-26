import {
  ArrowDown,
  ArrowLeft,
  Bell,
  BookOpen,
  Bot,
  ChartColumn,
  ChevronDown,
  ChevronRight,
  Database,
  FlaskConical,
  GitBranch,
  ListChecks,
  Lock,
  Menu,
  MessagesSquare,
  PanelRightClose,
  PanelRightOpen,
  Plug,
  Repeat2,
  TriangleAlert,
} from "lucide-react";
import type { MouseEvent } from "react";
import { statusOf } from "../status.ts";
import { hue } from "../thread.ts";

/**
 * The page's icons (lucide-react, one stroke style). Each is decorative
 * (`aria-hidden`): the button or label next to it carries the name. Add one
 * here when a view needs it, so the bundle holds only what is used.
 */
export const Icon = {
  Details: ChevronRight,
  Expand: ChevronDown,
  Down: ArrowDown,
  Back: ArrowLeft,
  HidePane: PanelRightClose,
  ShowPane: PanelRightOpen,
  Menu,
  Bell,
  Threads: MessagesSquare,
  Tasks: ListChecks,
  Workflows: GitBranch,
  Agents: Bot,
  Memory: BookOpen,
  Metrics: ChartColumn,
  Evals: FlaskConical,
  Database,
  Gate: Lock,
  Loop: Repeat2,
  Plugin: Plug,
  Alert: TriangleAlert,
} as const;

/** An agent's initial in a coloured circle; decorative, the name is always next to it. */
/**
 * For a card that decides something: the second click of a double-click lands
 * on whatever slid into the first one's place, so its buttons ignore it.
 */
export function ignoreDoubleClick(e: MouseEvent) {
  if (e.detail < 2 || !(e.target as Element).closest("button")) return;
  e.preventDefault();
  e.stopPropagation();
}

export function Avatar({ id }: { id: string }) {
  const human = id === "human";
  return (
    <span
      className={`avatar ${human ? "you" : `h${hue(id)}`}`}
      aria-hidden="true"
    >
      {human
        ? "Y"
        : (id.replace(/^(source|schedule):/, "")[0] ?? "?").toUpperCase()}
    </span>
  );
}

/** A display name: "You" for the human. */
export const who = (id: string) => (id === "human" ? "You" : id);

/** An agent's shown state: a key of status.ts, from `agentState`. */
export type Shown = string;

/** A status dot plus its word (from status.ts): colour never stands alone. */
export function Status({ state, count }: { state: Shown; count?: number }) {
  const s = statusOf(state);
  return (
    <span className={`status ${state} tone-${s.tone}`}>
      <span className="dot" aria-hidden="true" />
      {s.label}
      {count !== undefined && count > 1 && ` · ${count}`}
    </span>
  );
}

// What a needs-you card and a list row share: the item's key, its buttons, its
// task links and the line a label collapses to while Undo is possible.
import type { KeyboardEvent, ReactNode } from "react";
import { type EvalLabellingItem, stamp, TRIAL_WORD } from "../../evals.ts";
import type { Route } from "../../route.ts";
import { RouteLink } from "../RouteLink.tsx";

export type Verdict = "pass" | "fail";

export const keyOf = (i: { taskId: string; rubric: string }) =>
  `${i.taskId}:${i.rubric}`;

/** Who labels when no agent's label names it. */
export const LABELLER = "eval-labeller";

export const isAgentLabel = (label: EvalLabellingItem["label"]) =>
  label !== null && label.by !== "human" && !label.by.startsWith("feedback:");

export type ItemProps = {
  item: EvalLabellingItem;
  /** The label just made, still within its Undo window. */
  made: Verdict | null;
  /** Why the last label could not be saved. */
  error: string | undefined;
  /** The judge that gave the verdict shown is not calibrated: an estimate. */
  uncalibrated: boolean;
  nameOf: (target: string) => string;
  open: (r: Route) => void;
  onPick: (verdict: Verdict) => void;
  onSkip: () => void;
  onUndo: () => void;
  onWhy: (isOpen: boolean) => void;
};

/** The time of day, with the date before it when that day is not today. */
export const shortTime = (iso: string) => {
  const d = new Date(iso);
  return d.toDateString() === new Date().toDateString()
    ? d.toLocaleTimeString("en-GB", { hour: "2-digit", minute: "2-digit" })
    : stamp(iso);
};

/** P, F and (on cards) S, only when the item itself has focus. */
export function itemKeys(p: ItemProps, skips: boolean) {
  return (e: KeyboardEvent<HTMLElement>) => {
    if (e.target !== e.currentTarget) return;
    if (e.metaKey || e.ctrlKey || e.altKey || p.made !== null) return;
    const k = e.key.toLowerCase();
    if (k === "p") p.onPick("pass");
    else if (k === "f") p.onPick("fail");
    else if (k === "s" && skips) p.onSkip();
  };
}

export function TaskLink({
  words,
  id,
  open,
}: {
  words: "Judged task" | "Labelling task" | "Live task";
  id: string;
  open: (r: Route) => void;
}) {
  return (
    <RouteLink
      to={{ view: "tasks", id }}
      onOpen={open}
      className="ev-task-link"
    >
      {words} {id} <span aria-hidden="true">›</span>
    </RouteLink>
  );
}

export function PickButton({
  p,
  verdict,
  children,
}: {
  p: ItemProps;
  verdict: Verdict;
  children?: ReactNode;
}) {
  const word = verdict === "pass" ? "Pass" : "Fail";
  return (
    <button
      type="button"
      className="btn secondary"
      aria-label={`${word} ${p.item.taskId} (${p.item.rubric})`}
      onClick={() => p.onPick(verdict)}
    >
      {word}
      {children}
    </button>
  );
}

export function UndoLine({ p }: { p: ItemProps & { made: Verdict } }) {
  const { item, made } = p;
  const replaced = isAgentLabel(item.label) ? item.label : null;
  return (
    <p className="ev-label-done">
      {replaced ? (
        `Labelled ${made} by you · replaces ${replaced.by}'s ${replaced.verdict}`
      ) : (
        <>
          {TRIAL_WORD[made]} · Labelled by you · {p.nameOf(item.agent)}{" "}
          <span className="ev-run-id">{item.taskId}</span>
        </>
      )}{" "}
      ·{" "}
      <button type="button" className="btn secondary sm" onClick={p.onUndo}>
        Undo
      </button>
    </p>
  );
}

export function SaveError({ error }: { error: string | undefined }) {
  return error ? (
    <p className="ev-qitem-error" role="alert">
      Couldn't save the label: {error}. Try Pass or Fail again.
    </p>
  ) : null;
}

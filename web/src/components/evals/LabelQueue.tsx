import {
  type KeyboardEvent,
  useCallback,
  useContext,
  useEffect,
  useRef,
  useState,
} from "react";
import { api } from "../../api.ts";
import {
  type EvalLabelQueueItem,
  judgeCalibrated,
  queueCounts,
  stamp,
} from "../../evals.ts";
import { OpenRouteContext } from "../../hooks/openRoute.ts";
import { useFetched } from "../../hooks/useFetched.ts";
import type { Route } from "../../route.ts";
import { RouteLink } from "../RouteLink.tsx";
import { CalibrationStrip } from "./CalibrationStrip.tsx";
import { ErrorBox, Loading } from "./ErrorBox.tsx";

/** A label waits this long before it is sent, so Undo is real. */
export const UNDO_MS = 10_000;
/** The queue shows this many at a time. */
const PAGE = 20;

type Verdict = "pass" | "fail";
type Mark = { kind: "label"; verdict: Verdict } | { kind: "gone" };

const keyOf = (i: EvalLabelQueueItem) => `${i.taskId}:${i.rubric}`;

type Props = {
  query: Record<string, string> | undefined;
  nameOf: (target: string) => string;
  onRoute: (r: Route) => void;
  /** Called with the items still to label, whenever it changes (the nav shows it). */
  onWaiting?: (n: number) => void;
  /** Called when a label has reached the server, or failed to. */
  onSent?: () => void;
};

/**
 * `/evals/labels`: judged items that wait for the human's label, where the judge
 * and the caller disagree first. P, F and S act on the focused item. A label is
 * sent after 10 s, so Undo takes it back. The API cannot take a label back, so
 * whatever still waits is sent when the page is hidden or closed (a `keepalive`
 * request outlives it) and when the queue is left: no label is lost.
 */
export function LabelQueue({
  query,
  nameOf,
  onRoute,
  onWaiting,
  onSent,
}: Props) {
  const open = useContext(OpenRouteContext);
  const [tries, setTries] = useState(0);
  const { data, error } = useFetched(async () => {
    const [queue, rows] = await Promise.all([
      api.evalLabelQueue(500),
      api.evalCalibration(),
    ]);
    return { queue, rows };
  }, `evals-labels:${tries}`);
  const [marks, setMarks] = useState<Record<string, Mark>>({});
  const [failed, setFailed] = useState<Record<string, string>>({});
  const [shown, setShown] = useState(PAGE);
  const [focus, setFocus] = useState<string | null>(null);
  const list = useRef<HTMLUListElement>(null);
  const pending = useRef(
    new Map<
      string,
      {
        timer: ReturnType<typeof setTimeout>;
        item: EvalLabelQueueItem;
        v: Verdict;
      }
    >(),
  );

  const tell = useRef({ onWaiting, onSent });
  tell.current = { onWaiting, onSent };

  const send = useCallback(
    (item: EvalLabelQueueItem, verdict: Verdict, keepalive = false) => {
      const key = keyOf(item);
      api
        .evalLabel(
          { taskId: item.taskId, rubric: item.rubric, verdict },
          keepalive,
        )
        .then(() => setMarks((m) => ({ ...m, [key]: { kind: "gone" } })))
        .catch((e: unknown) => {
          setMarks((m) => {
            const { [key]: _, ...rest } = m;
            return rest;
          });
          setFailed((f) => ({
            ...f,
            [key]: e instanceof Error ? e.message : String(e),
          }));
        })
        .finally(() => tell.current.onSent?.());
    },
    [],
  );

  // What still waits for its 10 s is sent when the page is hidden or closed, and
  // when the queue is left. Each label is sent once: the timer is cleared first.
  useEffect(() => {
    const waiting = pending.current;
    const flush = () => {
      for (const { timer, item, v } of waiting.values()) {
        clearTimeout(timer);
        send(item, v, true);
      }
      waiting.clear();
    };
    const onHide = () => {
      if (document.visibilityState === "hidden") flush();
    };
    window.addEventListener("pagehide", flush);
    document.addEventListener("visibilitychange", onHide);
    return () => {
      window.removeEventListener("pagehide", flush);
      document.removeEventListener("visibilitychange", onHide);
      flush();
    };
  }, [send]);

  // The nav's count: everything the human has not decided on yet.
  const undecided = data
    ? data.queue.filter((i) => marks[keyOf(i)] === undefined).length
    : null;
  useEffect(() => {
    if (undecided !== null) tell.current.onWaiting?.(undecided);
  }, [undecided]);

  // Focus follows a decision to the next item, or back to an undone one.
  useEffect(() => {
    if (focus === null) return;
    const items = Array.from(list.current?.children ?? []) as HTMLElement[];
    items.find((el) => el.dataset.key === focus)?.focus();
  }, [focus]);

  if (error !== "" && !data) {
    return <ErrorBox error={error} onRetry={() => setTries((n) => n + 1)} />;
  }
  if (!data) return <Loading />;

  const rubric = query?.rubric ?? "all";
  // The rubric of the address is always an option, even with no item: a select
  // that cannot show it would say "All rubrics" over an empty list.
  const rubrics = [
    ...new Set([
      ...data.rows.map((r) => r.rubric),
      ...data.queue.map((i) => i.rubric),
      ...(rubric === "all" ? [] : [rubric]),
    ]),
  ].sort();
  const inRubric = data.queue.filter(
    (i) => rubric === "all" || i.rubric === rubric,
  );
  // Skipped and sent items are gone; a label waiting for its 10 s still shows.
  const visible = inRubric.filter((i) => marks[keyOf(i)]?.kind !== "gone");
  const waiting = visible.filter((i) => marks[keyOf(i)] === undefined);
  const counts = queueCounts(waiting);
  const strip = data.rows.filter(
    (r) => rubric === "all" || r.rubric === rubric,
  );

  const goRubric = (next: string) => {
    const { rubric: _, ...rest } = query ?? {};
    const q = next === "all" ? rest : { ...rest, rubric: next };
    onRoute({
      view: "evals",
      id: "labels",
      ...(Object.keys(q).length > 0 && { query: q }),
    });
  };
  const after = (item: EvalLabelQueueItem) => {
    const at = visible.indexOf(item);
    return visible.slice(at + 1).find((i) => marks[keyOf(i)] === undefined);
  };
  const decide = (item: EvalLabelQueueItem, verdict: Verdict) => {
    const key = keyOf(item);
    const next = after(item);
    pending.current.set(key, {
      item,
      v: verdict,
      timer: setTimeout(() => {
        pending.current.delete(key);
        send(item, verdict);
      }, UNDO_MS),
    });
    setFailed(({ [key]: _, ...rest }) => rest);
    setMarks((m) => ({ ...m, [key]: { kind: "label", verdict } }));
    setFocus(next ? keyOf(next) : null);
  };
  const skip = (item: EvalLabelQueueItem) => {
    const next = after(item);
    setMarks((m) => ({ ...m, [keyOf(item)]: { kind: "gone" } }));
    setFocus(next ? keyOf(next) : null);
  };
  const undo = (item: EvalLabelQueueItem) => {
    const key = keyOf(item);
    const p = pending.current.get(key);
    if (p) clearTimeout(p.timer);
    pending.current.delete(key);
    setMarks(({ [key]: _, ...rest }) => rest);
    setFocus(key);
  };
  const onKey = (e: KeyboardEvent<HTMLElement>, item: EvalLabelQueueItem) => {
    if (e.target !== e.currentTarget) return;
    if (e.metaKey || e.ctrlKey || e.altKey) return;
    if (marks[keyOf(item)] !== undefined) return;
    const k = e.key.toLowerCase();
    if (k === "p") decide(item, "pass");
    else if (k === "f") decide(item, "fail");
    else if (k === "s") skip(item);
  };

  return (
    <div className="ev-labels-view">
      <div className="ev-queue-head">
        <h3 className="ev-queue-title">
          {counts.total} to label · {counts.disagree} disagree
        </h3>
        <label className="mx-scope">
          <span>Rubric</span>
          <select value={rubric} onChange={(e) => goRubric(e.target.value)}>
            <option value="all">All rubrics</option>
            {rubrics.map((r) => (
              <option key={r} value={r}>
                {r}
              </option>
            ))}
          </select>
        </label>
      </div>
      <CalibrationStrip rows={strip} />
      {visible.length === 0 ? (
        <p className="ev-empty ev-card">
          <strong>Nothing to label.</strong> New judged tasks show up here after
          the next review.
        </p>
      ) : (
        <ul className="ev-queue" ref={list}>
          {visible.slice(0, shown).map((i) => {
            const key = keyOf(i);
            const mark = marks[key];
            const uncalibrated = !judgeCalibrated(
              data.rows,
              i.rubric,
              i.rubricSha,
              i.judgeModel,
            );
            return (
              <li
                key={key}
                data-key={key}
                // biome-ignore lint/a11y/noNoninteractiveTabindex: the item takes P, F and S
                tabIndex={0}
                className={`ev-qitem${i.disagrees ? " disagree" : ""}${mark ? " done" : ""}`}
                onKeyDown={(e) => onKey(e, i)}
              >
                {mark?.kind === "label" ? (
                  <p className="ev-label-done" role="status">
                    Labelled {mark.verdict} · {nameOf(i.agent)}{" "}
                    <span className="ev-run-id">{i.taskId}</span> ·{" "}
                    <button
                      type="button"
                      className="btn secondary sm"
                      onClick={() => undo(i)}
                    >
                      Undo
                    </button>
                  </p>
                ) : (
                  <>
                    <p className="ev-qitem-head">
                      {i.disagrees && (
                        <span className="ev-chip warn">
                          Judge {i.verdict} · caller rated {i.feedback}
                        </span>
                      )}
                      <span className="ev-chip">{i.rubric}</span>
                      <strong>{nameOf(i.agent)}</strong>
                      <span className="ev-run-id">
                        {i.taskId} · {stamp(i.at)}
                      </span>
                    </p>
                    <div className="ev-qitem-body">
                      <p
                        className={`ev-judge${uncalibrated ? " uncalibrated" : ""}`}
                      >
                        Judge:{" "}
                        <span className={`ev-judge-verdict ${i.verdict}`}>
                          {uncalibrated ? "~" : ""}
                          {i.verdict}
                        </span>
                        {i.reason && ` — ${i.reason}`}
                      </p>
                      {i.feedback && <p>Caller: rated {i.feedback}</p>}
                    </div>
                    {failed[key] && (
                      <p className="ev-qitem-error" role="alert">
                        Couldn't save the label: {failed[key]}.
                      </p>
                    )}
                    <div className="ev-qitem-actions">
                      <button
                        type="button"
                        className="btn secondary"
                        onClick={() => decide(i, "pass")}
                      >
                        Pass <kbd>P</kbd>
                      </button>
                      <button
                        type="button"
                        className="btn secondary"
                        onClick={() => decide(i, "fail")}
                      >
                        Fail <kbd>F</kbd>
                      </button>
                      <button
                        type="button"
                        className="btn secondary"
                        onClick={() => skip(i)}
                      >
                        Skip <kbd>S</kbd>
                      </button>
                      <RouteLink
                        to={{ view: "tasks", id: i.taskId }}
                        onOpen={open}
                        className="ev-open-task"
                      >
                        Open task ›
                      </RouteLink>
                    </div>
                  </>
                )}
              </li>
            );
          })}
        </ul>
      )}
      {visible.length > shown && (
        <button
          type="button"
          className="btn secondary"
          onClick={() => setShown((n) => n + PAGE)}
        >
          Show {Math.min(PAGE, visible.length - shown)} more
        </button>
      )}
    </div>
  );
}

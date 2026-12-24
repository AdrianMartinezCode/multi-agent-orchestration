import { stamp } from "../../evals.ts";
import {
  type ItemProps,
  itemKeys,
  keyOf,
  PickButton,
  SaveError,
  TaskLink,
  UndoLine,
} from "./labelItem.tsx";
import { WhyDisclosure } from "./WhyDisclosure.tsx";

/** An item only the human can decide: the labeller was unsure, may not see it, or failed. */
export function NeedsYouCard(p: ItemProps) {
  const { item, made, open } = p;
  const failed = item.state === "failed";
  const heldOut = item.reason === "held_out";
  const judge = item.judges.at(-1);
  const disagrees =
    (item.feedback === "good" && judge?.verdict === "fail") ||
    (item.feedback === "bad" && judge?.verdict === "pass");
  return (
    <li
      data-key={keyOf(item)}
      // biome-ignore lint/a11y/noNoninteractiveTabindex: the item takes P, F and S
      tabIndex={0}
      className={`ev-nitem${failed ? " failed" : ""}${made ? " done" : ""}`}
      onKeyDown={itemKeys(p, true)}
    >
      {made ? (
        <UndoLine p={{ ...p, made }} />
      ) : (
        <>
          <p className="ev-qitem-head">
            {failed ? (
              <span className="ev-chip bad">
                Failed
                {item.attempts > 0 &&
                  ` after ${item.attempts} ${item.attempts === 1 ? "try" : "tries"}`}
              </span>
            ) : (
              <span className="ev-chip accent">
                {heldOut ? "Held out" : "Agent unsure"}
              </span>
            )}
            {disagrees && (
              <span className="ev-chip warn">
                Judge {judge?.verdict} · caller rated {item.feedback}
              </span>
            )}
            <span className="ev-chip">{item.rubric}</span>
            <strong>{p.nameOf(item.agent)}</strong>
            <span className="ev-run-id">
              {item.taskId} · judged {stamp(item.judgedAt)}
            </span>
          </p>
          {failed && item.error && (
            <p className="ev-qitem-error">{item.error}</p>
          )}
          <dl className="ev-sides">
            <dt>Labeller</dt>
            <dd>
              {heldOut
                ? "Not given to the agent: this item belongs to a held-out run."
                : item.agentVerdict
                  ? `${item.agentVerdict}${item.rationale ? ` — ${item.rationale}` : ""}`
                  : "No answer"}
            </dd>
            <dt>Judge</dt>
            <dd className={`ev-judge${p.uncalibrated ? " uncalibrated" : ""}`}>
              <span className={`ev-judge-verdict ${judge?.verdict}`}>
                {p.uncalibrated ? "~" : ""}
                {judge?.verdict}
              </span>
              {judge?.reason && ` — ${judge.reason}`}
            </dd>
            <dt>Caller</dt>
            <dd>{item.feedback ? `rated ${item.feedback}` : "No rating"}</dd>
          </dl>
          {item.evidence.length > 0 && (
            <WhyDisclosure
              item={item}
              summary="Why unsure"
              counted
              open={open}
              onToggle={p.onWhy}
            />
          )}
          <SaveError error={p.error} />
          <div className="ev-qitem-actions">
            <PickButton p={p} verdict="pass">
              <kbd>P</kbd>
            </PickButton>
            <PickButton p={p} verdict="fail">
              <kbd>F</kbd>
            </PickButton>
            <button
              type="button"
              className="btn secondary"
              aria-label={`Skip ${item.taskId} (${item.rubric})`}
              onClick={p.onSkip}
            >
              Skip<kbd>S</kbd>
            </button>
            <span className="ev-links">
              <TaskLink words="Judged task" id={item.taskId} open={open} />
              {!heldOut && item.labelTaskId && (
                <TaskLink
                  words="Labelling task"
                  id={item.labelTaskId}
                  open={open}
                />
              )}
            </span>
          </div>
        </>
      )}
    </li>
  );
}

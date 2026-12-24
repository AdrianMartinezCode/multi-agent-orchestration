import { money, TRIAL_WORD } from "../../evals.ts";
import {
  type ItemProps,
  isAgentLabel,
  itemKeys,
  keyOf,
  LABELLER,
  PickButton,
  SaveError,
  shortTime,
  TaskLink,
  UndoLine,
} from "./labelItem.tsx";
import { WhyDisclosure } from "./WhyDisclosure.tsx";

function GivenBy({ item }: { item: ItemProps["item"] }) {
  const label = item.label;
  if (!label) return null;
  const at = shortTime(label.at);
  if (label.by.startsWith("feedback:")) {
    const rater = label.by.slice("feedback:".length);
    return (
      <span>
        from{" "}
        {rater === "human" ? (
          "your"
        ) : (
          <>
            <strong>{rater}</strong>'s
          </>
        )}{" "}
        rating · {at}
      </span>
    );
  }
  const human = label.by === "human";
  const was = item.agentVerdict;
  return (
    <span>
      by <strong>{human ? "you" : label.by}</strong>
      {human &&
        (was === "pass" || was === "fail") &&
        was !== label.verdict &&
        ` · replaced ${LABELLER}'s ${was}`}{" "}
      · {at}
    </span>
  );
}

/** The labeller's account of a labelled item, when it left one. */
function why(item: ItemProps["item"]): string | null {
  const { label, rationale, evidence } = item;
  if (!label || (!rationale && evidence.length === 0)) return null;
  if (isAgentLabel(label)) return `Why ${label.verdict}`;
  if (item.agentVerdict === "unsure") return `Why ${LABELLER} was unsure`;
  return item.agentVerdict ? `Why ${LABELLER} said ${item.agentVerdict}` : null;
}

/** One line of the list: an item being labelled, waiting, or labelled. */
export function LabelRow(p: ItemProps & { waiting: boolean }) {
  const { item, made, open } = p;
  const { label, state } = item;
  const judge = item.judges.at(-1);
  const differs = label !== null && judge && judge.verdict !== label.verdict;
  const summary = why(item);
  const minutes = item.startedAt
    ? Math.max(
        0,
        Math.floor((Date.now() - Date.parse(item.startedAt)) / 60_000),
      )
    : 0;
  return (
    <li
      data-key={keyOf(item)}
      // biome-ignore lint/a11y/noNoninteractiveTabindex: the item takes P and F
      tabIndex={0}
      className={`ev-lrow ${state}${differs ? " differs" : ""}${made ? " done" : ""}`}
      onKeyDown={itemKeys(p, false)}
    >
      {made ? (
        <UndoLine p={{ ...p, made }} />
      ) : (
        <>
          <p className="ev-lrow-state">
            {state === "labelled" && label ? (
              <span className={`ev-pill ${label.verdict}`}>
                {TRIAL_WORD[label.verdict]}
              </span>
            ) : (
              <>
                <span className={`ev-lb-dot ${state}`} aria-hidden="true" />
                <span>
                  {state === "working"
                    ? "Working"
                    : p.waiting
                      ? "Waiting"
                      : "Queued"}
                </span>
              </>
            )}
          </p>
          <div className="ev-lrow-main">
            <p>
              <span className="ev-chip">{item.rubric}</span>
              <strong>{p.nameOf(item.agent)}</strong>
              <span className="ev-run-id">{item.taskId}</span>
              {state === "working" && item.startedAt && (
                <span>
                  since {shortTime(item.startedAt)} · {minutes} min
                  {item.attempts > 1 && " · second try"}
                </span>
              )}
              {state === "queued" && (
                <span className="ev-run-id">
                  judged {shortTime(item.judgedAt)}
                </span>
              )}
              <GivenBy item={item} />
            </p>
            {label && (
              <p className="ev-lrow-judge">
                {differs ? (
                  <>
                    <span className="ev-chip warn">
                      Judge said {p.uncalibrated ? "~" : ""}
                      {judge.verdict}
                    </span>
                    {item.feedback && (
                      <span>Caller rated {item.feedback}</span>
                    )}
                  </>
                ) : (
                  <span>
                    Judge {p.uncalibrated ? "~" : ""}
                    {judge?.verdict}
                    {item.feedback && ` · Caller rated ${item.feedback}`}
                  </span>
                )}
              </p>
            )}
          </div>
          <div className="ev-lrow-side">
            <span className="ev-links">
              <TaskLink words="Judged task" id={item.taskId} open={open} />
              {state === "working" && item.labelTaskId && (
                <TaskLink words="Live task" id={item.labelTaskId} open={open} />
              )}
              {state === "labelled" && !summary && item.labelTaskId && (
                <TaskLink
                  words="Labelling task"
                  id={item.labelTaskId}
                  open={open}
                />
              )}
            </span>
            <span className="ev-lrow-acts">
              {label && (
                <span className="ev-lrow-cost">
                  {money(isAgentLabel(label) ? item.costUsd : null)}
                </span>
              )}
              <PickButton p={p} verdict="pass" />
              <PickButton p={p} verdict="fail" />
            </span>
          </div>
          <SaveError error={p.error} />
          {summary && (
            <WhyDisclosure
              item={item}
              summary={summary}
              counted={isAgentLabel(label)}
              rationale={item.rationale}
              open={open}
              onToggle={p.onWhy}
              footer={
                item.labelTaskId && (
                  <TaskLink
                    words="Labelling task"
                    id={item.labelTaskId}
                    open={open}
                  />
                )
              }
            />
          )}
        </>
      )}
    </li>
  );
}

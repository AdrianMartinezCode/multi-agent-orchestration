import type { ReactNode } from "react";
import type { EvalLabelEvidence, EvalLabellingItem } from "../../evals.ts";
import type { Route } from "../../route.ts";
import { RouteLink } from "../RouteLink.tsx";

function Source({
  e,
  open,
}: {
  e: EvalLabelEvidence;
  open: (r: Route) => void;
}) {
  if (e.kind === "result") return <span>Result</span>;
  if (e.kind === "file") {
    return <code>{`${e.path}:${e.line}`}</code>;
  }
  // The task page cannot open at a step, so the link names only the task.
  return (
    <span>
      {`Step ${e.step} · `}
      <RouteLink to={{ view: "tasks", id: e.taskId }} onOpen={open}>
        {`Task ${e.taskId} ›`}
      </RouteLink>
    </span>
  );
}

/** What the labeller went by: its rationale and evidence, closed at first. */
export function WhyDisclosure({
  item,
  summary,
  counted,
  rationale,
  footer,
  open,
  onToggle,
}: {
  item: EvalLabellingItem;
  summary: string;
  /** The summary ends with how many pieces of evidence there are. */
  counted?: boolean;
  /** Left out where the card already shows it. */
  rationale?: string | null;
  footer?: ReactNode;
  open: (r: Route) => void;
  onToggle: (isOpen: boolean) => void;
}) {
  const n = item.evidence.length;
  const sha = item.label?.rubricSha ?? item.rubricSha;
  return (
    <details
      className="ev-why"
      onToggle={(e) => onToggle(e.currentTarget.open)}
    >
      <summary>
        {summary}
        {counted && n > 0 && ` · ${n} piece${n === 1 ? "" : "s"} of evidence`}
        <span className="ev-visually-hidden">
          , {item.taskId} ({item.rubric})
        </span>
      </summary>
      <div className="ev-why-body">
        {rationale && <p>{rationale}</p>}
        {n > 0 && (
          <ul className="ev-evidence">
            {item.evidence.map((e) => (
              <li key={JSON.stringify(e)}>
                <Source e={e} open={open} />
                <blockquote>{e.quote}</blockquote>
              </li>
            ))}
          </ul>
        )}
        <p className="ev-why-foot">
          {footer}
          <span className="ev-run-id">
            {item.label?.model && `${item.label.model} · `}
            rubric {sha.slice(0, 7)}
          </span>
        </p>
      </div>
    </details>
  );
}

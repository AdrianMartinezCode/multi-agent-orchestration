import "../../styles/verification-loop.css";
import type { Route } from "../../route.ts";
import { plainTitle } from "../../thread.ts";
import {
  asLoopView,
  diffLine,
  exhaustedWords,
  outcomeWords,
  verdictWords,
} from "../../verification-loop.ts";
import type { WorkflowRun } from "../../wire.ts";
import type {
  LoopFile,
  LoopIteration,
  LoopRunView,
  VerificationLoopView,
} from "../../wire-verification-loop.ts";
import { RouteLink } from "../RouteLink.tsx";
import { Avatar, Icon } from "../ui.tsx";
import { SequencePanel } from "./SequencePanel.tsx";
import type { KindPanelProps } from "./types.ts";

/** How many runs the panel draws, newest first; the table below lists all. */
const MAX_RUNS = 5;

function FileCard({ f, title }: { f: LoopFile; title: string | undefined }) {
  return (
    <li className={`vl-card ${f.role}`}>
      <span className="step-k">
        {f.role === "maker" ? "maker" : `verifier · ${f.check} check`}
      </span>
      <span className="step-title">{title ?? f.file}</span>
      <span className="step-who">
        <Avatar id={f.agent} />
        {f.agent}
        <code className="xs muted">{f.file}</code>
      </span>
    </li>
  );
}

/** The loop: maker, then the verifiers side by side, and the way back. */
function LoopDiagram({
  view,
  titles,
}: {
  view: VerificationLoopView;
  titles: Map<string, string>;
}) {
  const s = view.settings;
  const title = (f: LoopFile) => titles.get(f.file.replace(/\.md$/, ""));
  return (
    <figure className="vl-diagram" aria-label="The loop">
      <div className="vl-lane">
        <ol className="vl-row" aria-label="Maker">
          <FileCard f={view.maker} title={title(view.maker)} />
        </ol>
        <span className="vl-arrow" aria-hidden="true">
          ›
        </span>
        <ol className="vl-row vl-verifiers" aria-label="Verifiers, at once">
          {view.verifiers.map((v) => (
            <FileCard key={v.file} f={v} title={title(v)} />
          ))}
        </ol>
      </div>
      <p className="vl-back">
        <Icon.Loop size={14} aria-hidden="true" />
        <span>
          Blocking findings go back to the maker, at most{" "}
          <strong>{`${s.maxIterations} iterations`}</strong>
        </span>
      </p>
    </figure>
  );
}

/** When the loop passes, when it stops, and what it may not touch. */
function Exits({ view }: { view: VerificationLoopView }) {
  const s = view.settings;
  return (
    <dl className="vl-exits">
      <dt>Passes</dt>
      <dd>when every verifier says pass (minor findings never block)</dd>
      <dt>Stops</dt>
      <dd>
        {[
          `after ${s.maxIterations} iterations`,
          "when the same blocking findings come back twice",
          ...(s.budgetUsd !== undefined ? [`at $${s.budgetUsd} spent`] : []),
        ].join(", ")}
        {`; then ${exhaustedWords(s.onExhausted)}`}
      </dd>
      {s.protectedPaths.length > 0 && (
        <>
          <dt>Protected</dt>
          <dd>
            {s.protectedPaths.map((p) => (
              <code key={p}>{p}</code>
            ))}{" "}
            (a change to these is blocking)
          </dd>
        </>
      )}
    </dl>
  );
}

function IterationRow({
  it,
  first,
  sentBack,
  max,
  onOpen,
}: {
  it: LoopIteration;
  first: boolean;
  /** A later iteration exists, so its findings went back to the maker. */
  sentBack: boolean;
  max: number;
  onOpen: (r: Route) => void;
}) {
  const v = verdictWords(it.verdict);
  return (
    <li className="vl-iter">
      <span className="vl-n num">{`${it.n}/${max}`}</span>
      <div className="vl-iter-body">
        <div className="vl-chips">
          {it.maker && (
            <RouteLink
              to={{ view: "tasks", id: it.maker.task }}
              onOpen={onOpen}
              title={`Open the maker's task (${it.maker.state})`}
              className="vl-chip tone-muted"
            >
              {`${it.maker.agent} made`}
            </RouteLink>
          )}
          {it.verifiers.length === 0 && (
            <span className="xs muted">not verified yet</span>
          )}
          {it.verifiers.map((c) => {
            const w = verdictWords(c.verdict);
            return (
              <RouteLink
                key={c.task}
                to={{ view: "tasks", id: c.task }}
                onOpen={onOpen}
                title={`Open ${c.agent}'s check`}
                className={`vl-chip tone-${w.tone}`}
              >
                {`${c.agent}: ${w.label}`}
              </RouteLink>
            );
          })}
          {it.verifiers.length > 0 && (
            <span className={`vl-verdict tone-${v.tone}`}>
              {it.verdict === "pending" ? "checking" : `verdict: ${v.label}`}
            </span>
          )}
        </div>
        {it.verdict !== "pending" && (
          <p className="xs muted">{diffLine(it, first)}</p>
        )}
        {it.blocking.length > 0 && (
          <details className="vl-findings">
            <summary>
              {sentBack ? "Findings sent back" : "Open findings"}
            </summary>
            <ul>
              {it.blocking.map((f) => (
                <li key={f}>{f}</li>
              ))}
            </ul>
          </details>
        )}
      </div>
    </li>
  );
}

function RunCard({
  run,
  meta,
  onOpen,
}: {
  run: LoopRunView;
  meta: WorkflowRun | undefined;
  onOpen: (r: Route) => void;
}) {
  const o = outcomeWords(run.outcome);
  const last = run.iterations[run.iterations.length - 1];
  return (
    <li className="vl-run">
      <header className="vl-run-head">
        <RouteLink
          to={{ view: "tasks", id: run.task }}
          onOpen={onOpen}
          title="Open the run's task"
          className="vl-run-title"
        >
          {meta ? plainTitle(meta.title) : run.task}
        </RouteLink>
        <span className={`vl-verdict tone-${o.tone}`}>{o.label}</span>
        <span className="xs muted num">
          {`iteration ${last?.n ?? 0}/${run.maxIterations}`}
        </span>
        {run.chip && <span className="chip at">{run.chip}</span>}
      </header>
      {run.iterations.length === 0 ? (
        <p className="xs muted">No maker task yet.</p>
      ) : (
        <ol className="vl-iters" aria-label="Iterations">
          {run.iterations.map((it, i) => (
            <IterationRow
              key={it.n}
              it={it}
              first={i === 0}
              sentBack={i < run.iterations.length - 1}
              max={run.maxIterations}
              onOpen={onOpen}
            />
          ))}
        </ol>
      )}
    </li>
  );
}

/** A verification loop (ADR 0119): the loop, its exits, and each run's iterations. */
export function VerificationLoopPanel(props: KindPanelProps) {
  const { detail, onOpen } = props;
  const view = asLoopView(detail.kindView);
  if (!view) return <SequencePanel {...props} />;
  const titles = new Map(detail.steps.map((s) => [s.id, s.title]));
  const roled = new Set(
    [view.maker, ...view.verifiers].map((f) => f.file.replace(/\.md$/, "")),
  );
  const others = detail.steps.filter((s) => !roled.has(s.id));
  const runs = view.runs.slice(0, MAX_RUNS);
  return (
    <div className="vl-panel">
      <LoopDiagram view={view} titles={titles} />
      <Exits view={view} />
      {others.length > 0 && (
        <ul className="vl-others" aria-label="Other files">
          {others.map((s) => (
            <li key={s.id}>
              <code>{`${s.id}.md`}</code> {s.title}
            </li>
          ))}
        </ul>
      )}
      {runs.length > 0 && (
        <section aria-labelledby="vl-runs">
          <h3 id="vl-runs">Loop runs</h3>
          <ol className="vl-runs">
            {runs.map((r) => (
              <RunCard
                key={r.task}
                run={r}
                meta={detail.runs.find((m) => m.task === r.task)}
                onOpen={onOpen}
              />
            ))}
          </ol>
        </section>
      )}
    </div>
  );
}

import { useState } from "react";
import type {
  AdaptiveKindView,
  PlanStepView,
  PlanView,
} from "../../../../src/core/app/queries/plan-view.ts";
import { when } from "../../format.ts";
import type { Route } from "../../route.ts";
import { RouteLink } from "../RouteLink.tsx";
import { TaskState } from "../TaskTree.tsx";
import { Avatar, Icon } from "../ui.tsx";
import type { KindPanelProps } from "./types.ts";

/** How many plans show before "Show all". */
const FIRST_PLANS = 3;

const STATUS_LABEL: Record<PlanStepView["status"], string> = {
  pending: "Pending",
  running: "Running",
  done: "Done",
  failed: "Failed",
  skipped: "Skipped",
};

const APPROVAL_LABEL: Record<PlanView["approval"], string> = {
  pending: "Waiting for approval",
  approved: "Approved",
  rejected: "Rejected",
  "not-required": "No approval needed",
};

function isAdaptive(v: unknown): v is AdaptiveKindView {
  return (
    typeof v === "object" &&
    v !== null &&
    Array.isArray((v as AdaptiveKindView).library) &&
    Array.isArray((v as AdaptiveKindView).plans)
  );
}

/** "Planner: planner · up to 8 steps · approval above small · …" */
function Settings({ s }: { s: AdaptiveKindView["settings"] }) {
  const approval =
    s.approval === "always"
      ? "every plan is approved"
      : s.approval === "never"
        ? "no approval"
        : `approval above ${s.approveAbove}`;
  return (
    <p className="ad-settings">
      <span>
        {s.planner ? (
          <>
            Planned by <Avatar id={s.planner} /> <strong>{s.planner}</strong>
          </>
        ) : (
          "Planned by the lead"
        )}
      </span>
      <span>{`up to ${s.maxSteps} steps`}</span>
      <span>{approval}</span>
      <span>{`sizes ${s.sizes.join(" → ")}`}</span>
      {s.reviewFrom && <span>{`checked from ${s.reviewFrom} on`}</span>}
    </p>
  );
}

function Library({ library }: { library: AdaptiveKindView["library"] }) {
  return (
    <ul className="ad-library" aria-label="Step library">
      {library.map((t) => (
        <li key={t.name} className="ad-tmpl">
          <div className="ad-tmpl-top">
            <span className="ad-tmpl-name">{t.name}</span>
            {t.agent ? (
              <span className="step-who">
                <Avatar id={t.agent} />
                {t.agent}
              </span>
            ) : (
              <span className="step-who muted">the lead</span>
            )}
          </div>
          <p className="ad-when">
            <span className="muted">When </span>
            {t.when}
          </p>
          <div className="wf-chips">
            {t.cost && <span className="chip">{`cost ${t.cost}`}</span>}
            {t.writes && <span className="chip">writes</span>}
            {t.checks && <span className="chip">checks</span>}
            {t.gate === "human" && (
              <span className="chip">
                <Icon.Gate size={12} aria-hidden="true" />
                you approve
              </span>
            )}
          </div>
        </li>
      ))}
    </ul>
  );
}

/** The steps as stages: each dependency level is a stage, its steps may run at once. */
function Steps({ plan }: { plan: PlanView }) {
  const stages = new Map<number, PlanStepView[]>();
  for (const s of plan.steps) {
    stages.set(s.level, [...(stages.get(s.level) ?? []), s]);
  }
  return (
    <ol className="ad-stages" aria-label="Plan steps">
      {[...stages.entries()]
        .sort(([a], [b]) => a - b)
        .map(([level, steps]) => (
          <li key={level} className="ad-stage">
            <span className="ad-stage-k">
              {`Stage ${level + 1}`}
              {steps.length > 1 && " · in parallel"}
            </span>
            <ul className="ad-steps">
              {steps.map((s) => (
                <Step key={s.id} s={s} now={plan.current.includes(s.id)} />
              ))}
            </ul>
          </li>
        ))}
    </ol>
  );
}

function Step({ s, now }: { s: PlanStepView; now: boolean }) {
  return (
    <li
      className={`ad-step st-${s.status}${now ? " now" : ""}`}
      aria-current={now ? "step" : undefined}
    >
      <span className={`ad-mark st-${s.status}`} aria-hidden="true" />
      <div className="ad-step-main">
        <div className="ad-step-top">
          <span className="ad-step-id">{s.id}</span>
          <span className="ad-step-title">{s.title}</span>
        </div>
        <div className="ad-step-meta">
          <span className={`ad-status st-${s.status}`}>
            {STATUS_LABEL[s.status]}
          </span>
          {s.agent ? (
            <span className="step-who">
              <Avatar id={s.agent} />
              {s.agent}
            </span>
          ) : (
            <span className="step-who muted">the lead</span>
          )}
          <span className="muted">{`template ${s.template}`}</span>
          {s.gate === "human" && (
            <span className="chip">
              <Icon.Gate size={12} aria-hidden="true" />
              you approve
            </span>
          )}
          {s.dependsOn.length > 0 && (
            <span className="muted">{`after ${s.dependsOn.join(", ")}`}</span>
          )}
        </div>
        {s.acceptance.length > 0 && (
          <ul className="ad-accept" aria-label={`Done when (${s.id})`}>
            {s.acceptance.map((a) => (
              <li key={a}>{a}</li>
            ))}
          </ul>
        )}
        {s.note && <p className="ad-note">{s.note}</p>}
      </div>
    </li>
  );
}

function Revisions({ plan }: { plan: PlanView }) {
  return (
    <ol className="ad-revs" aria-label="Revisions">
      {plan.revisions.map((r) => (
        <li key={r.version}>
          <span className="ad-rev-v">{`v${r.version}`}</span>
          <span>
            {r.reason ?? "First plan"}
            <span className="muted">
              {` · ${r.size}, ${r.steps} steps · ${r.by} · ${when(r.createdAt)}`}
            </span>
            {r.added.length > 0 && (
              <span className="ad-diff add">{`+ added ${r.added.join(", ")}`}</span>
            )}
            {r.removed.length > 0 && (
              <span className="ad-diff del">{`− dropped ${r.removed.join(", ")}`}</span>
            )}
          </span>
        </li>
      ))}
    </ol>
  );
}

function PlanCard({
  plan,
  onOpen,
}: {
  plan: PlanView;
  onOpen: (r: Route) => void;
}) {
  const nowNames = plan.current
    .map((id) => {
      const s = plan.steps.find((x) => x.id === id);
      return s?.agent ? `${id} (${s.agent})` : id;
    })
    .join(", ");
  const over =
    plan.state && ["completed", "failed", "canceled"].includes(plan.state);
  const pct = plan.total === 0 ? 0 : Math.round((plan.done / plan.total) * 100);
  return (
    <article className="ad-plan" aria-label={`Plan for ${plan.title}`}>
      <header className="ad-plan-head">
        <RouteLink
          to={{ view: "tasks", id: plan.task }}
          onOpen={onOpen}
          className="ad-plan-title"
          title="Open the task"
        >
          {plan.title}
        </RouteLink>
        {plan.state && <TaskState state={plan.state} />}
      </header>
      <div className="wf-chips">
        <span className="chip">{`size ${plan.size}`}</span>
        <span className={`chip ad-appr ap-${plan.approval}`}>
          {APPROVAL_LABEL[plan.approval]}
          {plan.approval === "approved" &&
            plan.approvedVersion !== undefined &&
            ` (v${plan.approvedVersion})`}
        </span>
        <span className="chip">{`v${plan.version}`}</span>
      </div>
      <div className="ad-progress">
        <div
          className="ad-bar"
          role="progressbar"
          aria-label="Steps done"
          aria-valuemin={0}
          aria-valuemax={plan.total}
          aria-valuenow={plan.done}
        >
          <span style={{ width: `${pct}%` }} />
        </div>
        <span className="xs num">{`${plan.done}/${plan.total} done`}</span>
      </div>
      <p className="ad-now">
        {over
          ? `Run ${plan.state}.`
          : plan.approval === "pending"
            ? "Waiting for approval before the first step."
            : plan.approval === "rejected"
              ? "The plan was rejected; the lead re-plans or stops."
              : nowNames
                ? `Now: ${nowNames}`
                : "Nothing is ready: a step failed or waits on another."}
      </p>
      <p className="ad-rationale">{plan.rationale}</p>
      {plan.risks.length > 0 && (
        <ul className="wf-chips ad-risks" aria-label="Risks">
          {plan.risks.map((r) => (
            <li key={r} className="chip ad-risk">
              <Icon.Alert size={12} aria-hidden="true" />
              {r}
            </li>
          ))}
        </ul>
      )}
      <Steps plan={plan} />
      {plan.revisions.length > 1 ? (
        <details className="ad-revs-box" open>
          <summary>{`Revisions · ${plan.revisions.length}`}</summary>
          <Revisions plan={plan} />
        </details>
      ) : null}
    </article>
  );
}

/** An adaptive workflow (ADR 0120): each run's plan, then the step library it is built from. */
export function AdaptivePanel({ detail, onOpen }: KindPanelProps) {
  const [all, setAll] = useState(false);
  const view = detail.kindView;
  if (!isAdaptive(view)) {
    return <p className="muted">This adaptive workflow sent no plan data.</p>;
  }
  const plans = all ? view.plans : view.plans.slice(0, FIRST_PLANS);
  return (
    <div className="ad-panel">
      <Settings s={view.settings} />
      <h3>{`Plans · ${view.plans.length}`}</h3>
      {view.plans.length === 0 ? (
        <p className="muted">
          No plans yet. The planner stores one when a run starts; each run's
          steps are chosen from the library below.
        </p>
      ) : (
        <>
          {plans.map((p) => (
            <PlanCard key={p.task} plan={p} onOpen={onOpen} />
          ))}
          {view.plans.length > FIRST_PLANS && (
            <button
              type="button"
              className="btn secondary"
              onClick={() => setAll((a) => !a)}
            >
              {all ? "Show fewer" : `Show all ${view.plans.length} plans`}
            </button>
          )}
        </>
      )}
      <h3>{`Step library · ${view.library.length}`}</h3>
      <Library library={view.library} />
    </div>
  );
}

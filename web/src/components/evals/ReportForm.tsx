import {
  type FormEvent,
  type KeyboardEvent,
  useContext,
  useEffect,
  useRef,
  useState,
} from "react";
import { api } from "../../api.ts";
import { OpenRouteContext } from "../../hooks/openRoute.ts";
import { Icon } from "../ui.tsx";
import { TaskLink } from "./BehaviourReports.tsx";

type Kind = "bug" | "bad-decision" | "regression" | "suspicious" | "other";

const COSTLY: { kind: Kind; label: string; hint?: string }[] = [
  { kind: "bug", label: "Bug", hint: "Did something wrong or broke something" },
  {
    kind: "bad-decision",
    label: "Bad decision",
    hint: "Chose badly: wrong agent, skipped a step",
  },
  { kind: "regression", label: "Regression", hint: "Used to get this right" },
];
const FREE: typeof COSTLY = [
  { kind: "suspicious", label: "Suspicious", hint: "Looks off, not sure yet" },
  { kind: "other", label: "Other" },
];

type Sent = Awaited<ReturnType<typeof api.evalReport>>;

type Props = {
  /** An agent id or `team:<id>`. */
  target: string;
  /** The name to show in sentences. */
  targetName: string;
  /** The task the report is about, when it is filed from a task. */
  taskId?: string | undefined;
  onClose: () => void;
  /** Called once the report is stored, so a list of reports can fetch again. */
  onSent?: (() => void) | undefined;
};

/**
 * The trigger, the open state and the focus of an inline report form: the
 * trigger gets `aria-expanded`, and closing the form puts focus back on it.
 */
export function useReportForm() {
  const trigger = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  return {
    open,
    trigger: {
      ref: trigger,
      "aria-expanded": open,
      onClick: () => setOpen((o) => !o),
    },
    onClose: () => {
      setOpen(false);
      trigger.current?.focus();
    },
  };
}

/** "Report behaviour" (ADR 0173): what happened, what was expected, and what it costs. */
export function ReportForm({
  target,
  targetName,
  taskId,
  onClose,
  onSent,
}: Props) {
  const open = useContext(OpenRouteContext);
  const [kind, setKind] = useState<Kind | null>(null);
  const [what, setWhat] = useState("");
  const [expected, setExpected] = useState("");
  const [invalid, setInvalid] = useState({ kind: false, what: false });
  const [problem, setProblem] = useState("");
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState<Sent | null>(null);
  const first = useRef<HTMLInputElement>(null);
  const whatBox = useRef<HTMLTextAreaElement>(null);
  useEffect(() => first.current?.focus(), []);

  if (sent) {
    return (
      <ReportResult
        sent={sent}
        targetName={targetName}
        onView={() =>
          open({
            view: "evals",
            id: "reports",
            query: { report: sent.report.id },
          })
        }
        onClose={onClose}
      />
    );
  }

  const submit = (e: FormEvent) => {
    e.preventDefault();
    const missing = { kind: kind === null, what: what.trim() === "" };
    setInvalid(missing);
    if (kind === null || missing.what) {
      // Focus goes to the first field with a problem, whose error is tied to it.
      (missing.kind ? first : whatBox).current?.focus();
      return;
    }
    setBusy(true);
    setProblem("");
    api
      .evalReport({
        target,
        kind,
        what: what.trim(),
        ...(expected.trim() !== "" && { expected: expected.trim() }),
        ...(taskId && { task_ids: [taskId] }),
      })
      .then(
        (done) => {
          setSent(done);
          onSent?.();
        },
        (err) => setProblem(err instanceof Error ? err.message : String(err)),
      )
      .finally(() => setBusy(false));
  };
  const onKey = (e: KeyboardEvent) => {
    if (e.key === "Escape" && !busy) {
      e.stopPropagation();
      onClose();
    }
  };
  const radio = (k: (typeof COSTLY)[number]) => (
    <div key={k.kind} className="ev-form-kind">
      <label>
        <input
          type="radio"
          name={`ev-report-kind-${target}`}
          value={k.kind}
          ref={k.kind === "bug" ? first : undefined}
          checked={kind === k.kind}
          aria-invalid={invalid.kind ? "true" : undefined}
          aria-describedby={
            [
              invalid.kind ? "ev-form-kind-error" : "",
              k.hint ? `ev-form-hint-${k.kind}` : "",
            ]
              .filter(Boolean)
              .join(" ") || undefined
          }
          onChange={() => {
            setKind(k.kind);
            setInvalid((v) => ({ ...v, kind: false }));
          }}
        />
        <span>{k.label}</span>
      </label>
      {k.hint && (
        <small id={`ev-form-hint-${k.kind}`} className="ev-form-hint">
          {k.hint}
        </small>
      )}
    </div>
  );
  return (
    <form
      className="ev-card ev-form"
      aria-label="Report behaviour"
      noValidate
      onSubmit={submit}
      onKeyDown={onKey}
    >
      <h3>Report behaviour</h3>
      <p className="ev-form-about">
        {taskId
          ? `About ${targetName} · task ${taskId}`
          : `About ${targetName}`}
      </p>
      <fieldset
        className="ev-form-kinds"
        aria-describedby={invalid.kind ? "ev-form-kind-error" : undefined}
      >
        <legend>Kind</legend>
        <fieldset className="ev-form-group">
          <legend>Starts an investigation now, up to about $3</legend>
          {COSTLY.map(radio)}
        </fieldset>
        <fieldset className="ev-form-group">
          <legend>Waits for the weekly review, no cost now</legend>
          {FREE.map(radio)}
        </fieldset>
        {invalid.kind && (
          <p id="ev-form-kind-error" className="ev-form-invalid">
            Pick a kind.
          </p>
        )}
      </fieldset>
      <label className="ev-form-field">
        <span>What happened</span>
        <textarea
          ref={whatBox}
          rows={4}
          value={what}
          aria-required="true"
          aria-invalid={invalid.what ? "true" : undefined}
          aria-describedby={invalid.what ? "ev-form-what-error" : undefined}
          onChange={(e) => {
            setWhat(e.target.value);
            if (e.target.value.trim() !== "")
              setInvalid((v) => ({ ...v, what: false }));
          }}
        />
      </label>
      {invalid.what && (
        <p id="ev-form-what-error" className="ev-form-invalid">
          Say what happened.
        </p>
      )}
      <label className="ev-form-field">
        <span>Expected (optional)</span>
        <textarea
          rows={2}
          value={expected}
          onChange={(e) => setExpected(e.target.value)}
        />
      </label>
      <p className="ev-form-note">
        {`If ${targetName} already has an investigation open, this report joins it at no extra cost. A second report on ${targetName} within 7 days also starts one.`}
      </p>
      {problem && (
        <div className="mx-error" role="alert">
          <Icon.Alert size={16} aria-hidden="true" />
          <p>{`Couldn't send the report: ${problem}.`}</p>
        </div>
      )}
      <div className="ev-form-actions">
        <button type="submit" className="btn primary" disabled={busy}>
          {busy
            ? "Sending…"
            : kind === null || kind === "suspicious" || kind === "other"
              ? "Send report"
              : "Send and investigate"}
        </button>
        <button
          type="button"
          className="btn secondary"
          disabled={busy}
          onClick={onClose}
        >
          Cancel
        </button>
      </div>
    </form>
  );
}

function ReportResult({
  sent,
  targetName,
  onView,
  onClose,
}: {
  sent: Sent;
  targetName: string;
  onView: () => void;
  onClose: () => void;
}) {
  const { report, outcome, warning } = sent;
  const link = report.investigation_task;
  // The form that was focused is gone: focus the message, so it is read and
  // the next Tab reaches View report.
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => box.current?.focus(), []);
  return (
    <div
      ref={box}
      tabIndex={-1}
      className={`ev-form-result${warning !== undefined ? " warn" : ""}`}
      role="status"
    >
      {warning !== undefined ? (
        <>
          <p>
            <strong>Report recorded, but no investigation started.</strong>
          </p>
          <p className="ev-form-warning">{`${warning}. It waits for the weekly review.`}</p>
        </>
      ) : outcome === "investigating" ? (
        <>
          <p>
            <strong>Report sent. An investigation started.</strong>
          </p>
          <p>
            Task {link ? <TaskLink id={link} /> : null} for eval-lead, budget
            $3. Its verdict shows up in Behaviour reports and in Needs you.
          </p>
        </>
      ) : outcome === "joined" ? (
        <>
          <p>
            <strong>
              {`Report sent. It joined the investigation already open on ${targetName}.`}
            </strong>
          </p>
          <p>Task {link ? <TaskLink id={link} /> : null}. No extra cost.</p>
        </>
      ) : (
        <p>
          <strong>Report sent. It waits for the weekly review.</strong>
        </p>
      )}
      <div className="ev-form-actions">
        <button type="button" className="btn primary sm" onClick={onView}>
          View report
        </button>
        <button type="button" className="btn secondary sm" onClick={onClose}>
          Close
        </button>
      </div>
    </div>
  );
}

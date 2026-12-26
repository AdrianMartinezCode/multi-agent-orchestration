import {
  type FormEvent,
  type KeyboardEvent,
  useContext,
  useEffect,
  useRef,
  useState,
} from "react";
import { api, Unreachable } from "../../api.ts";
import { OpenRouteContext } from "../../hooks/openRoute.ts";
import { useDraft } from "../../hooks/useDraft.ts";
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
  /** False for a form that came back by itself: focus stays where it is. */
  takeFocus?: boolean;
};

/** One draft per task, else per agent or team (ADR 0194). */
const draftName = (target: string, taskId?: string) =>
  taskId ? `task:${taskId}` : target;

/**
 * The trigger, the open state and the focus of an inline report form: the
 * trigger gets `aria-expanded`, and closing the form puts focus back on it. A
 * form left open is open again when its host comes back, without taking focus.
 */
export function useReportForm(target: string, taskId?: string) {
  const trigger = useRef<HTMLButtonElement>(null);
  const name = draftName(target, taskId);
  const left = useDraft(`report-open:${name}`);
  const open = left.text !== "";
  const clicked = useRef("");
  return {
    open,
    takeFocus: clicked.current === name,
    trigger: {
      ref: trigger,
      "aria-expanded": open,
      onClick: () => {
        clicked.current = open ? "" : name;
        left.setText(open ? "" : "open");
      },
    },
    onClose: () => {
      clicked.current = "";
      left.setText("");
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
  takeFocus = true,
}: Props) {
  const open = useContext(OpenRouteContext);
  // What is typed lives in the page's draft store: a change of tab or view
  // keeps it, and a send that went through drops it.
  const name = draftName(target, taskId);
  const kindDraft = useDraft(`report-kind:${name}`);
  const whatDraft = useDraft(`report-what:${name}`);
  const expectedDraft = useDraft(`report-expected:${name}`);
  const openDraft = useDraft(`report-open:${name}`);
  const kind = (kindDraft.text || null) as Kind | null;
  const what = whatDraft.text;
  const expected = expectedDraft.text;
  const busy = whatDraft.sending;
  const [invalid, setInvalid] = useState({ kind: false, what: false });
  const [problem, setProblem] = useState("");
  const [sent, setSent] = useState<Sent | null>(null);
  const first = useRef<HTMLInputElement>(null);
  const whatBox = useRef<HTMLTextAreaElement>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: only on mount.
  useEffect(() => {
    if (takeFocus) first.current?.focus();
  }, []);
  // A sent report's result is not reopened; nor is a form that left mid-send.
  const delivered = useRef(false);
  const gone = useRef(false);
  const forget = () => openDraft.store.write(openDraft.key, "");
  // biome-ignore lint/correctness/useExhaustiveDependencies: only on unmount.
  useEffect(() => {
    gone.current = false;
    return () => {
      gone.current = true;
      if (delivered.current) forget();
    };
  }, []);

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
    whatDraft.store.setSending(whatDraft.key, true);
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
          delivered.current = true;
          for (const d of [kindDraft, whatDraft, expectedDraft]) d.setText("");
          if (gone.current) forget();
          setSent(done);
          onSent?.();
        },
        // An unreachable server's message already says what was not sent.
        (err) =>
          setProblem(
            err instanceof Unreachable
              ? err.message
              : `Couldn't send the report: ${err instanceof Error ? err.message : String(err)}.`,
          ),
      )
      .finally(() => whatDraft.store.setSending(whatDraft.key, false));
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
            kindDraft.setText(k.kind);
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
            whatDraft.setText(e.target.value);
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
          onChange={(e) => expectedDraft.setText(e.target.value)}
        />
      </label>
      <p className="ev-form-note">
        {`If ${targetName} already has an investigation open, this report joins it at no extra cost. A second report on ${targetName} within 7 days also starts one.`}
      </p>
      {problem && (
        <div className="mx-error" role="alert">
          <Icon.Alert size={16} aria-hidden="true" />
          <p>{problem}</p>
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

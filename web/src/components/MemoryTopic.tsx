import type { ReactNode } from "react";
import type { MemoryTopicView } from "../memory-types.ts";
import {
  type ClaudeRow,
  fullDay,
  needle,
  plural,
  shortDay,
  splitMatches,
} from "../memory-view.ts";

/** The text with every match of the filter in `<mark>`. */
export function Marked({ text, q }: { text: string; q: string }) {
  if (needle(q) === "") return <>{text}</>;
  return (
    <>
      {splitMatches(text, q).map((p, i) =>
        p.hit ? (
          // biome-ignore lint/suspicious/noArrayIndexKey: the parts of one string have no other key
          <mark key={i}>{p.text}</mark>
        ) : (
          // biome-ignore lint/suspicious/noArrayIndexKey: the parts of one string have no other key
          <span key={i}>{p.text}</span>
        ),
      )}
    </>
  );
}

type Shell = {
  title: ReactNode;
  chips?: ReactNode;
  preview: ReactNode;
  count: ReactNode;
  /** Opened from the start: a filter has matched inside. */
  open: boolean;
  children: ReactNode;
};

/**
 * One closed line that opens in place (ADR 0152): a marker, the name, a
 * one-line preview and the count. A `<details>`, so Enter and Space toggle it.
 */
function Row({ title, chips, preview, count, open, children }: Shell) {
  return (
    <details
      key={open ? "open" : "closed"}
      className="memory-topic"
      open={open}
    >
      <summary>
        <span className="mt-chev" aria-hidden="true" />
        <span className="mt-name">{title}</span>
        <span className="mt-chips">{chips}</span>
        <span className="mt-preview">{preview}</span>
        <span className="mt-count">{count}</span>
      </summary>
      <div className="mt-body">{children}</div>
    </details>
  );
}

const when = (iso: string | null) =>
  iso ? (
    <time dateTime={iso} title={fullDay(iso)}>
      {shortDay(iso)}
    </time>
  ) : null;

/**
 * An agent's topic. `scope` ("Role" or a repo's title) starts the preview where
 * rows of several scopes sit together, as in the agent drawer. A filter `q`
 * opens the row and marks its matches.
 */
export function MemoryTopic({
  topic,
  scope,
  fork = false,
  q = "",
}: {
  topic: MemoryTopicView;
  scope?: string;
  /** The scope is a fork of a repo: shows the `fork` chip. */
  fork?: boolean;
  q?: string;
}) {
  const first = topic.notes[0] ?? topic.description;
  return (
    <Row
      open={needle(q) !== ""}
      title={
        <span translate="no">
          <Marked text={topic.name} q={q} />
        </span>
      }
      chips={
        <>
          {fork && <span className="chip fork">fork</span>}
          {topic.always && <span className="chip always">always loaded</span>}
          {topic.readOnly && <span className="chip">read-only</span>}
        </>
      }
      preview={scope ? `${scope} · ${first}` : first}
      count={
        <>
          {plural(topic.notes.length, "note")}
          {topic.modified && " · "}
          {when(topic.modified)}
        </>
      }
    >
      {topic.readOnly ? (
        <p className="hint">
          From the old MEMORY.md. Run{" "}
          <code translate="no">pnpm cli memory import</code> to sort it into
          scopes.
        </p>
      ) : (
        topic.description && (
          <p className="muted">
            <Marked text={topic.description} q={q} />
          </p>
        )
      )}
      <ul>
        {topic.notes.map((n) => (
          <li key={n}>
            <Marked text={n} q={q} />
          </li>
        ))}
      </ul>
    </Row>
  );
}

/** One of the human's Claude Code notes: the hook as its preview, the body when opened. */
export function ClaudeTopic({ row, q = "" }: { row: ClaudeRow; q?: string }) {
  return (
    <Row
      open={needle(q) !== ""}
      title={<Marked text={row.title} q={q} />}
      chips={row.type && <span className="chip">{row.type}</span>}
      preview={row.hook}
      count={when(row.modified)}
    >
      <p className="mt-text">
        <Marked text={row.body} q={q} />
      </p>
      <p className="hint mono">
        {row.type ? `${row.file} · ${row.type}` : row.file}
        {row.modified && ` · modified ${fullDay(row.modified)}`}
      </p>
    </Row>
  );
}

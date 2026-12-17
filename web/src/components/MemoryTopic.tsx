import type { ReactNode } from "react";
import type { MemoryTopicView } from "../memory-types.ts";
import { type ClaudeRow, fullDay, plural, shortDay } from "../memory-view.ts";

type Shell = {
  title: ReactNode;
  chips?: ReactNode;
  preview: ReactNode;
  count: ReactNode;
  /** Opened from the start (a filter has matched inside). */
  open?: boolean;
  children: ReactNode;
};

/**
 * One closed line that opens in place (ADR 0152): a marker, the name, a
 * one-line preview and the count. A `<details>`, so Enter and Space toggle it.
 */
function Row({ title, chips, preview, count, open, children }: Shell) {
  return (
    <details className="memory-topic" open={open}>
      <summary>
        <span className="mt-chev" aria-hidden="true" />
        <span className="mt-name">{title}</span>
        {chips}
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
 * rows of several scopes sit together, as in the agent drawer.
 */
export function MemoryTopic({
  topic,
  scope,
  open,
}: {
  topic: MemoryTopicView;
  scope?: string;
  open?: boolean;
}) {
  const first = topic.notes[0] ?? topic.description;
  return (
    <Row
      {...(open !== undefined && { open })}
      title={<span translate="no">{topic.name}</span>}
      chips={
        <>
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
        topic.description && <p className="muted">{topic.description}</p>
      )}
      <ul>
        {topic.notes.map((n) => (
          <li key={n}>{n}</li>
        ))}
      </ul>
    </Row>
  );
}

/** One of the human's Claude Code notes: the hook as its preview, the body when opened. */
export function ClaudeTopic({ row, open }: { row: ClaudeRow; open?: boolean }) {
  return (
    <Row
      {...(open !== undefined && { open })}
      title={row.title}
      chips={<span className="chip">{row.type}</span>}
      preview={row.hook}
      count={when(row.modified)}
    >
      <p className="mt-text">{row.body}</p>
      <p className="hint mono">
        {`${row.file} · ${row.type}`}
        {row.modified && ` · modified ${fullDay(row.modified)}`}
      </p>
    </Row>
  );
}

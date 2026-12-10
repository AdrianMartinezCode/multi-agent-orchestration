import type { AgentDetails } from "../wire.ts";

type Memory = AgentDetails["memory"];
type Topic = Memory["role"][number];

const count = (n: number) => `${n} ${n === 1 ? "note" : "notes"}`;

const day = (iso: string) =>
  new Date(iso).toLocaleDateString(undefined, {
    year: "numeric",
    month: "short",
    day: "numeric",
  });

/** One topic: a closed `<details>` whose summary says what is inside. */
function TopicItem({ topic }: { topic: Topic }) {
  return (
    <details className="memory-topic">
      <summary>
        <span className="memory-name" translate="no">
          {topic.name}
        </span>
        {topic.always && <span className="badge">always</span>}
        {topic.readOnly && <span className="badge">read-only</span>}
        <span className="meta">
          {count(topic.notes.length)}
          {topic.modified && (
            <>
              {" · "}
              <time dateTime={topic.modified}>{day(topic.modified)}</time>
            </>
          )}
        </span>
      </summary>
      {topic.readOnly ? (
        <p className="hint">
          From the old MEMORY.md. Run{" "}
          <code translate="no">pnpm cli memory import</code> to sort it into
          scopes.
        </p>
      ) : (
        topic.description && <p>{topic.description}</p>
      )}
      <ul>
        {topic.notes.map((n) => (
          <li key={n}>{n}</li>
        ))}
      </ul>
    </details>
  );
}

function Group({
  title,
  path,
  topics,
}: {
  title: string;
  path?: string | null;
  topics: Topic[];
}) {
  return (
    <div className="memory-group">
      <h5 translate={path === undefined ? undefined : "no"}>
        {title}
        {path && <span className="muted mono"> {path}</span>}
      </h5>
      {topics.map((t) => (
        <TopicItem key={t.name} topic={t} />
      ))}
    </div>
  );
}

/** The agent's notes by scope, read-only (ADR 0124). */
export function AgentMemory({ memory }: { memory: Memory }) {
  const empty = memory.role.length === 0 && memory.projects.length === 0;
  return (
    <section aria-label="Memory" className="memory">
      <h4>Memory</h4>
      <p className="hint">
        Notes the agent saves with remember. Role notes apply in every project;
        project notes load only when it works on that repo.
      </p>
      {empty ? (
        <p className="hint memory-empty">
          No notes yet. The agent adds them with remember; they are stored in{" "}
          <code translate="no">{memory.dir}</code>.
        </p>
      ) : (
        <>
          {memory.role.length > 0 && (
            <Group title="Role" topics={memory.role} />
          )}
          {memory.projects.map((p) => (
            <Group key={p.key} title={p.key} path={p.path} topics={p.topics} />
          ))}
        </>
      )}
    </section>
  );
}

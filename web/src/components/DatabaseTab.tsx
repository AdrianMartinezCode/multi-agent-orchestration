import { useEffect, useState } from "react";
import { api } from "../api.ts";
import type { DbTable, TablePage } from "../wire.ts";

const LONG = 80;

/** A cell: short values as they are, long ones folded, objects as JSON. */
function Cell({ value }: { value: unknown }) {
  if (value === null || value === undefined)
    return <span className="null">null</span>;
  const text =
    typeof value === "object" ? JSON.stringify(value, null, 2) : String(value);
  if (text.length <= LONG && !text.includes("\n")) return <>{text}</>;
  return (
    <details>
      <summary>{text.slice(0, LONG).replace(/\s+/g, " ")}…</summary>
      <pre>{text}</pre>
    </details>
  );
}

/** The stored data, read-only, one table at a time, newest first (ADR 0046). */
export function DatabaseTab({ onError }: { onError: (e: unknown) => void }) {
  const [tables, setTables] = useState<{ name: DbTable; rows: number }[]>([]);
  const [table, setTable] = useState<DbTable>("messages");
  const [pages, setPages] = useState<TablePage[]>([]);

  useEffect(() => {
    api.tables().then(setTables, onError);
  }, [onError]);

  useEffect(() => {
    let live = true;
    setPages([]);
    api.table(table, null).then(
      (p) => live && setPages([p]),
      (e) => live && onError(e),
    );
    return () => {
      live = false;
    };
  }, [table, onError]);

  const rows = pages.flatMap((p) => p.rows);
  const next = pages.at(-1)?.next ?? null;
  const columns = [...new Set(rows.flatMap((r) => Object.keys(r)))];
  const older = () =>
    next !== null &&
    api.table(table, next).then((p) => setPages((ps) => [...ps, p]), onError);

  return (
    <section className="database" aria-label="Database">
      <nav className="tables" aria-label="Tables">
        {tables.map((t) => (
          <button
            key={t.name}
            type="button"
            className={`thread${t.name === table ? " selected" : ""}`}
            aria-pressed={t.name === table}
            onClick={() => setTable(t.name)}
          >
            {t.name} <span className="id">{t.rows}</span>
          </button>
        ))}
      </nav>
      <div className="table-box">
        <p className="hint">
          Read-only. Newest first. {rows.length} rows shown.
        </p>
        {rows.length === 0 ? (
          <p className="hint">No rows.</p>
        ) : (
          <table className="grid">
            <thead>
              <tr>
                {columns.map((c) => (
                  <th key={c}>{c}</th>
                ))}
              </tr>
            </thead>
            <tbody>
              {rows.map((r) => (
                <tr key={String(r._rowid)}>
                  {columns.map((c) => (
                    <td key={c}>
                      <Cell value={r[c]} />
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {next !== null && (
          <button type="button" className="older" onClick={older}>
            Older rows
          </button>
        )}
      </div>
    </section>
  );
}

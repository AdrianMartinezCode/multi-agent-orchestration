import { useCallback, useEffect, useRef, useState } from "react";
import { api } from "../api.ts";
import { errorText } from "../format.ts";
import type { DbTable, TablePage } from "../wire.ts";
import { ListDetail } from "./ListDetail.tsx";

const LONG = 80;
/** Values this short never wrap (ids, statuses, threads). */
const SHORT = 24;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ISO_TIME = /^\d{4}-\d\d-\d\dT[\d:.]+Z$/;

/** A cell: short values as they are, long ones folded, objects as JSON. */
function Cell({ value }: { value: unknown }) {
  if (value === null || value === undefined)
    return <span className="null">null</span>;
  const text =
    typeof value === "object" ? JSON.stringify(value, null, 2) : String(value);
  // UUIDs are long and alike: the first 8 characters, the whole on hover.
  if (UUID.test(text)) {
    return (
      <span className="id" title={text}>
        {text.slice(0, 8)}
      </span>
    );
  }
  if (ISO_TIME.test(text)) return <span className="id">{text}</span>;
  if (text.length <= SHORT && !text.includes("\n"))
    return <span className="nw">{text}</span>;
  if (text.length <= LONG && !text.includes("\n")) return <>{text}</>;
  return (
    <details>
      <summary>{text.slice(0, LONG).replace(/\s+/g, " ")}…</summary>
      <pre>{text}</pre>
    </details>
  );
}

/** The stored data, read-only, one table at a time, newest first (ADR 0046). */
export function DatabaseTab({
  table: routed = null,
  onTable,
  onBack,
}: {
  /** "‹ Tables" on a phone: back to the list of tables. */
  onBack?: () => void;
  /** The table in the address (`/db/:table`), else the first one. */
  table?: string | null;
  onTable: (table: DbTable) => void;
}) {
  const [tables, setTables] = useState<{ name: DbTable; rows: number }[]>([]);
  // Back on the list the table last opened stays marked, not the default.
  const last = useRef(routed);
  if (routed !== null) last.current = routed;
  const table = (routed ?? last.current ?? "messages") as DbTable;
  const setTable = onTable;
  const [pages, setPages] = useState<TablePage[]>([]);
  // A failed read is said here, where the rows would be.
  const [error, setError] = useState("");
  const [listError, setListError] = useState("");
  const fail = useCallback((e: unknown) => setError(errorText(e)), []);

  useEffect(() => {
    api.tables().then(setTables, (e) => setListError(errorText(e)));
  }, []);

  useEffect(() => {
    let live = true;
    setPages([]);
    setError("");
    api.table(table, null).then(
      (p) => live && setPages([p]),
      (e) => live && fail(e),
    );
    return () => {
      live = false;
    };
  }, [table, fail]);

  const rows = pages.flatMap((p) => p.rows);
  const next = pages.at(-1)?.next ?? null;
  const columns = [...new Set(rows.flatMap((r) => Object.keys(r)))];
  // Columns holding long text get room to read it.
  const wide = new Set(
    columns.filter((c) =>
      rows.some((r) => {
        const v = r[c];
        return typeof v === "object"
          ? v !== null
          : String(v ?? "").length > SHORT * 2;
      }),
    ),
  );
  // The page being read, so a second click does not read it again.
  const asked = useRef("");
  const older = () => {
    const page = `${table} ${next}`;
    if (next === null || asked.current === page) return;
    asked.current = page;
    setError("");
    api
      .table(table, next)
      .then((p) => setPages((ps) => [...ps, p]), fail)
      .finally(() => {
        asked.current = "";
      });
  };

  return (
    <section className="database" aria-label="Database">
      <ListDetail
        className="ld-fill"
        picked={routed !== null}
        back={{ view: "database", id: null }}
        backLabel="Tables"
        onBack={() => onBack?.()}
        list={
          <nav className="tables" aria-label="Tables">
            {tables.map((t) => (
              <button
                key={t.name}
                type="button"
                className={t.name === table ? "selected" : undefined}
                aria-pressed={t.name === table}
                onClick={() => setTable(t.name)}
              >
                {t.name} <span className="muted">{t.rows}</span>
              </button>
            ))}
          </nav>
        }
        detail={
          <div className="table-box">
            <h2 className="table-name">{table}</h2>
            <p className="hint">
              Read-only. Newest first.
              {pages.length > 0 && ` ${rows.length} rows shown.`}
            </p>
            {(error || listError) && (
              <p className="error" role="alert">
                {error || listError}
              </p>
            )}
            {pages.length === 0 ? (
              !error && <p className="hint">Loading…</p>
            ) : rows.length === 0 ? (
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
                        <td
                          key={c}
                          data-label={c}
                          className={wide.has(c) ? "wide" : undefined}
                        >
                          <Cell value={r[c]} />
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
            {next !== null && (
              <button
                type="button"
                className="btn secondary older"
                onClick={older}
              >
                Older rows
              </button>
            )}
          </div>
        }
      />
    </section>
  );
}

import { useEffect, useState } from "react";
import type { Entity, EntitySummary } from "../../../src/contract/gate.ts";
import { api } from "../api.ts";
import { useFetched } from "../hooks/useFetched.ts";
import type { Route } from "../route.ts";
import { FactsPanel } from "./FactsPanel.tsx";
import { ClauseLink, DecisionChip, GateLink } from "./GateBits.tsx";
import { ListDetail } from "./ListDetail.tsx";

type Props = {
  entity: string | null;
  rule: string | null;
  onRoute: (r: Route, opts?: { replace?: boolean }) => void;
};

const GROUPS: { kind: EntitySummary["kind"]; title: string }[] = [
  { kind: "core", title: "Core" },
  { kind: "feature", title: "Features" },
  { kind: "lib", title: "Library" },
  { kind: "team", title: "Teams" },
  { kind: "agent", title: "Agents" },
];

const entityRoute = (id: string, query?: Record<string, string>): Route => ({
  view: "gate",
  id: "rules",
  sub: id,
  ...(query && { query }),
});

function Affected({
  rule,
  entity,
  onRoute,
}: {
  rule: string;
  entity: string;
  onRoute: Props["onRoute"];
}) {
  const a = useFetched(() => api.gateAffected(rule), `aff:${rule}`);
  if (a.error)
    return (
      <p className="gt-note bad" role="alert">
        Could not load who is affected: {a.error}.
      </p>
    );
  if (!a.data) return <p className="muted">Loading who is affected…</p>;
  const n = a.data.agents.length;
  return (
    <section className="gt-panel" aria-label="Who is affected">
      <h3>
        {rule}
        {a.data.clause && (
          <>
            {" "}
            <ClauseLink c={a.data.clause} onOpen={onRoute} />
          </>
        )}
      </h3>
      <pre className="gt-source">{a.data.text}</pre>
      {n === 0 ? (
        <p>
          No agent is affected: no agent is in the team and none loads this
          file.
        </p>
      ) : (
        <>
          <p>
            Applies to {n} {n === 1 ? "agent" : "agents"}
          </p>
          <ul className="gt-affected">
            {a.data.agents.map((g) => (
              <li key={g.id}>
                <strong>{g.id}</strong> · Through {g.through} · Changed
                decisions, 7 days:{" "}
                <GateLink
                  to={{
                    view: "gate",
                    id: "decisions",
                    query: {
                      agent: g.id,
                      rule: a.data?.rule ?? rule,
                      decision: "all",
                    },
                  }}
                  onOpen={onRoute}
                >
                  {Object.entries(g.changed7d)
                    .map(([d, c]) => `${d} ${c}`)
                    .join(", ") || "none"}
                </GateLink>
              </li>
            ))}
          </ul>
        </>
      )}
      <GateLink to={entityRoute(entity)} onOpen={onRoute}>
        Close
      </GateLink>
    </section>
  );
}

function EntityDetail({
  e,
  rule,
  onRoute,
}: {
  e: Entity;
  rule: string | null;
  onRoute: Props["onRoute"];
}) {
  // A file:line link opens /gate/rules/<entity>#L<line> and scrolls to that clause.
  useEffect(() => {
    const id = window.location.hash.slice(1);
    if (id) document.getElementById(id)?.scrollIntoView?.({ block: "center" });
  }, []);
  const byPred = new Map<string, Entity["clauses"]>();
  for (const c of e.clauses) {
    byPred.set(c.ref.pred, [...(byPred.get(c.ref.pred) ?? []), c]);
  }
  return (
    <div className="gt-entity">
      <h2>{e.id}</h2>
      <p className="muted">
        {e.clauseCount} clauses ·{" "}
        {e.files.map((f) => f.path).join(", ") || "no file"}
        {e.members && ` · members: ${e.members.join(", ")}`}
      </p>
      {e.error && (
        <p className="gt-note bad" role="alert">
          {e.error}
        </p>
      )}
      {e.files.map(
        (f) =>
          f.loadError && (
            <p key={f.path} className="gt-note bad" role="alert">
              {f.path}:{f.loadError.line}: {f.loadError.message}
            </p>
          ),
      )}
      {rule && <Affected rule={rule} entity={e.id} onRoute={onRoute} />}
      {e.restricts && e.restricts.length > 0 && (
        <section aria-label="Restrict clauses">
          <h3>
            restrict/3 for {e.label}{" "}
            <span className="muted">can only make a decision stricter</span>
          </h3>
          {e.restricts.map((r) => (
            <article key={`${r.ref.file}:${r.ref.line}`} className="gt-clause">
              <p>
                <ClauseLink c={r.ref} onOpen={onRoute} /> ·{" "}
                <strong>{r.name}</strong>{" "}
                {r.decision && <DecisionChip d={r.decision} />} ·{" "}
                <span>{r.via}</span> · {r.form} · {r.strength}
              </p>
              <pre className="gt-source">{r.text}</pre>
            </article>
          ))}
        </section>
      )}
      {e.facts && e.facts.length > 0 && (
        <FactsPanel decision={[]} agent={e.facts} />
      )}
      {[...byPred].map(([pred, clauses]) => (
        <section key={pred} aria-label={pred}>
          <h3>{pred}</h3>
          {clauses.map((c) => (
            <article
              key={c.ref.line}
              id={`L${c.ref.line}`}
              className="gt-clause"
            >
              <p className="muted">
                clause {c.ref.index} · line {c.ref.line}
                {c.hasCut && " · has a cut"}
                {c.rule && (
                  <>
                    {" · "}
                    <GateLink
                      to={entityRoute(e.id, { rule: c.rule })}
                      onOpen={onRoute}
                    >
                      Who is affected by {c.rule}
                    </GateLink>
                  </>
                )}
              </p>
              <pre className="gt-source">{c.text}</pre>
            </article>
          ))}
        </section>
      ))}
    </div>
  );
}

/** Rules per entity: core, features, library, teams, agents (DESIGN.md "Rules browser"). */
export function RulesBrowser({ entity, rule, onRoute }: Props) {
  const [tries, setTries] = useState(0);
  const [filter, setFilter] = useState("");
  const list = useFetched(api.gateRules, `rules:${tries}`);
  const detail = useFetched(
    entity ? () => api.gateRule(entity) : null,
    `rule:${entity}`,
  );
  const needle = filter.trim().toLowerCase();
  const shown = (list.data?.entities ?? []).filter(
    (e) => needle === "" || `${e.id} ${e.label}`.toLowerCase().includes(needle),
  );
  const back = { view: "gate", id: "rules" } as const;
  return (
    <ListDetail
      className="gt-rules"
      picked={entity !== null}
      back={back}
      backLabel="Rules"
      onBack={() => onRoute(back)}
      list={
        <nav aria-label="Rule entities" className="gt-entities">
          <input
            type="search"
            aria-label="Filter rules"
            placeholder="Filter, e.g. no_heldout"
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
          />
          {list.error && (
            <p className="gt-note bad" role="alert">
              Could not load the rules: {list.error}.{" "}
              <button
                type="button"
                className="btn sm"
                onClick={() => setTries((n) => n + 1)}
              >
                Try again
              </button>
            </p>
          )}
          {GROUPS.map((g) => {
            const items = shown.filter((e) => e.kind === g.kind);
            if (items.length === 0) return null;
            return (
              <div key={g.kind}>
                <h3>{g.title}</h3>
                <ul>
                  {items.map((e) => (
                    <li key={e.id}>
                      <a
                        href={`/gate/rules/${encodeURIComponent(e.id)}`}
                        aria-current={entity === e.id ? "page" : undefined}
                        onClick={(ev) => {
                          if (
                            ev.metaKey ||
                            ev.ctrlKey ||
                            ev.shiftKey ||
                            ev.button !== 0
                          )
                            return;
                          ev.preventDefault();
                          onRoute(entityRoute(e.id));
                        }}
                      >
                        {e.label} <span className="muted">{e.clauseCount}</span>
                        {e.error && <span className="gt-tag">error</span>}
                      </a>
                    </li>
                  ))}
                </ul>
              </div>
            );
          })}
        </nav>
      }
      detail={
        entity === null ? (
          <p className="muted">
            Pick a core file, feature, team or agent to read its rules.
          </p>
        ) : detail.error ? (
          <p className="gt-note bad" role="alert">
            Could not load the rules of {entity}: {detail.error}.
          </p>
        ) : detail.data ? (
          <EntityDetail
            key={entity}
            e={detail.data}
            rule={rule}
            onRoute={onRoute}
          />
        ) : (
          <p className="muted" aria-busy="true">
            Loading rules…
          </p>
        )
      }
    />
  );
}

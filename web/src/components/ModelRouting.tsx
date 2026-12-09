import { useEffect, useState } from "react";
import { api } from "../api.ts";
import { reasonText } from "../failure-reasons.ts";
import { clock } from "../rows.ts";
import type { CatalogView } from "../wire.ts";

type Props = {
  /** The agent's `model:`: a model, chain, router or inline chain `a > b`. */
  model: string;
  /** Bumped when turns finish, so health is fetched again. */
  version: number;
};

const describeWhen = (when: Record<string, unknown>): string =>
  Object.entries(when)
    .map(([k, v]) => `${k} ${Array.isArray(v) ? v.join("|") : String(v)}`)
    .join(", ") || "always";

/** One model's line: where it runs and whether it can take a call now. */
function Member({ name, view }: { name: string; view: CatalogView }) {
  const m = view.models.find((x) => x.name === name);
  const h = view.health[name];
  const keySet =
    view.providers.find((p) => p.name === m?.provider)?.keySet ?? true;
  let status = "ready";
  let cls = "ready";
  if (!keySet) {
    status = "key not set";
    cls = "cooling";
  } else if (h?.coolUntil) {
    status = `cooling until ${clock(new Date(h.coolUntil).toISOString())}${h.lastReason ? ` (${reasonText(h.lastReason)})` : ""}`;
    cls = "cooling";
  } else if (h?.lastReason) {
    status = `last failed (${reasonText(h.lastReason)})`;
  }
  return (
    <li>
      <b>{name}</b>
      {m && ` ${m.provider}/${m.model}`} · <span className={cls}>{status}</span>
      {h &&
        h.callsToday > 0 &&
        ` · ${h.callsToday} ${h.callsToday === 1 ? "call" : "calls"} today`}
    </li>
  );
}

/**
 * How a provider agent picks its model (ADR 0062): a fixed model, a fallback
 * chain with each member's health, or a router's rules.
 */
export function ModelRouting({ model, version }: Props) {
  const [view, setView] = useState<CatalogView | null>(null);
  const [error, setError] = useState("");

  // biome-ignore lint/correctness/useExhaustiveDependencies: version is the refetch trigger
  useEffect(() => {
    let alive = true;
    api.models().then(
      (v) => alive && setView(v),
      (e) => alive && setError(e instanceof Error ? e.message : String(e)),
    );
    return () => {
      alive = false;
    };
  }, [version]);

  if (error) return <p className="error">{error}</p>;
  if (!view) return <p className="hint">Loading…</p>;
  const chain = view.chains.find((c) => c.name === model);
  const router = view.routers.find((r) => r.name === model);
  const inline = model.includes(">")
    ? model.split(">").map((s) => s.trim())
    : undefined;
  const members = chain?.models ?? inline;

  return (
    <section aria-label="Model routing" className="routing">
      <h3>Model</h3>
      {router ? (
        <>
          <p>
            Router <b>{model}</b>: the first matching rule picks the model.
          </p>
          <ol>
            {router.rules.map((r) => (
              <li key={r.name}>
                {r.name}: {describeWhen(r.when)} → <code>{r.use}</code>
              </li>
            ))}
            <li>
              otherwise → <code>{router.default}</code>
            </li>
          </ol>
        </>
      ) : members ? (
        <>
          <p>
            Chain <b>{chain ? model : "inline"}</b>
            {chain && ` (${chain.strategy})`}: tries each model in order and
            skips any that is cooling down or over its limits.
          </p>
          <ol className="members" aria-label="Chain models">
            {members.map((name) => (
              <Member key={name} name={name} view={view} />
            ))}
          </ol>
        </>
      ) : (
        <>
          <p>Fixed model: no fallback.</p>
          <ul className="members">
            <Member name={model} view={view} />
          </ul>
        </>
      )}
    </section>
  );
}

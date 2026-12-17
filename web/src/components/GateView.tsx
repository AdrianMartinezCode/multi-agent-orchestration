import { type KeyboardEvent, useState } from "react";
import { api } from "../api.ts";
import { useFetched } from "../hooks/useFetched.ts";
import type { Route } from "../route.ts";
import { DecisionList } from "./DecisionList.tsx";
import { ExplainForm } from "./ExplainForm.tsx";
import { MODE_WORDS } from "./GateBits.tsx";
import { RecordingSetting } from "./RecordingSetting.tsx";
import { RulesBrowser } from "./RulesBrowser.tsx";
import { TraceView } from "./TraceView.tsx";

const TABS = [
  { id: "decisions", label: "Decisions" },
  { id: "rules", label: "Rules" },
  { id: "explain", label: "Explain an action" },
] as const;

type Props = {
  route: Route;
  onRoute: (r: Route, opts?: { replace?: boolean }) => void;
  agents: string[];
};

/**
 * Gate: what the gate decided and why (ADR 0153). Decisions with their proof
 * trees, the rules per entity, and what-if. The address holds the tab, the
 * decision or entity, and the filters (ADR 0112).
 */
export function GateView({ route, onRoute, agents }: Props) {
  const tab = TABS.find((t) => t.id === route.id)?.id ?? "decisions";
  const query = route.query ?? {};
  const [tries, setTries] = useState(0);
  const [openSetting, setOpenSetting] = useState(query.traces !== undefined);
  const settings = useFetched(api.gateSettings, `gs:${tries}`);
  const go = (id: (typeof TABS)[number]["id"]) => onRoute({ view: "gate", id });
  const move = (e: KeyboardEvent, i: number) => {
    const to = {
      ArrowRight: i + 1,
      ArrowLeft: i - 1,
      Home: 0,
      End: TABS.length - 1,
    }[e.key];
    const target =
      to === undefined ? undefined : TABS[(to + TABS.length) % TABS.length];
    if (target) {
      e.preventDefault();
      go(target.id);
      document.getElementById(`gate-tab-${target.id}`)?.focus();
    }
  };
  const decisionId = route.sub === undefined ? NaN : Number(route.sub);

  return (
    <section className="gate" aria-label="Gate">
      <header className="gt-top">
        <h1>Gate</h1>
        <div className="tabs" role="tablist" aria-label="Gate">
          {TABS.map((t, i) => (
            <button
              key={t.id}
              id={`gate-tab-${t.id}`}
              type="button"
              role="tab"
              className={`tab${tab === t.id ? " selected" : ""}`}
              aria-selected={tab === t.id}
              aria-controls="gate-panel"
              tabIndex={tab === t.id ? 0 : -1}
              onClick={() => go(t.id)}
              onKeyDown={(e) => move(e, i)}
            >
              {t.label}
            </button>
          ))}
        </div>
        <button
          type="button"
          className="btn sm gt-traces"
          aria-expanded={openSetting}
          aria-controls="gate-setting"
          onClick={() => setOpenSetting((v) => !v)}
        >
          Traces: {settings.data ? MODE_WORDS[settings.data.default] : "…"} ·
          Change
        </button>
      </header>
      {openSetting && (
        <div id="gate-setting">
          {settings.data ? (
            <RecordingSetting
              settings={settings.data}
              agents={agents}
              onSaved={() => setTries((n) => n + 1)}
            />
          ) : (
            <p className="muted" role={settings.error ? "alert" : undefined}>
              {settings.error
                ? `Could not load the recording setting: ${settings.error}.`
                : "Loading the recording setting…"}
            </p>
          )}
        </div>
      )}
      <div
        id="gate-panel"
        role="tabpanel"
        aria-labelledby={`gate-tab-${tab}`}
        className="gt-panelbody"
      >
        {tab === "decisions" ? (
          Number.isInteger(decisionId) ? (
            <TraceView
              key={decisionId}
              id={decisionId}
              query={query}
              onRoute={onRoute}
            />
          ) : (
            <DecisionList query={query} agents={agents} onRoute={onRoute} />
          )
        ) : tab === "rules" ? (
          <RulesBrowser
            entity={route.sub ?? null}
            rule={query.rule ?? null}
            onRoute={onRoute}
          />
        ) : (
          <ExplainForm agents={agents} query={query} onRoute={onRoute} />
        )}
      </div>
    </section>
  );
}

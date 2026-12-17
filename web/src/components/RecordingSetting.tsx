import { useState } from "react";
import type {
  Mode,
  TraceSettings,
  TraceSettingsView,
} from "../../../src/contract/gate.ts";
import { api } from "../api.ts";

const MODES: { id: Mode; label: string }[] = [
  { id: "off", label: "Off" },
  { id: "non_allow", label: "Asks and denials" },
  { id: "all", label: "All decisions" },
];

const mb = (n: number) => `${(n / 1_000_000).toFixed(1)} MB`;

/**
 * What gets recorded: the default mode, and per-agent overrides, saved as soon
 * as it changes (PUT /api/settings/gate-traces).
 */
export function RecordingSetting({
  settings,
  agents,
  onSaved,
}: {
  settings: TraceSettingsView;
  agents: string[];
  onSaved: () => void;
}) {
  const [error, setError] = useState("");
  const [saved, setSaved] = useState(false);
  const save = (next: TraceSettings) => {
    setError("");
    setSaved(false);
    api.putGateSettings(next).then(
      () => {
        setSaved(true);
        onSaved();
      },
      (e) => setError(e instanceof Error ? e.message : String(e)),
    );
  };
  const overrides = Object.entries(settings.agents);
  const free = agents.filter((a) => !(a in settings.agents));
  const { stats } = settings;
  return (
    <section className="gt-panel gt-setting" aria-label="Recording">
      <h3 id="gt-rec">Record decision traces</h3>
      <div role="radiogroup" aria-labelledby="gt-rec" className="gt-seg">
        {MODES.map((m) => (
          <label key={m.id} className={settings.default === m.id ? "on" : ""}>
            <input
              type="radio"
              name="gt-mode"
              value={m.id}
              checked={settings.default === m.id}
              onChange={() => save({ default: m.id, agents: settings.agents })}
            />
            {m.label}
          </label>
        ))}
      </div>
      <p className="muted gt-hint">
        A full trace is about 240 KB (10 KB compressed); allows are about 91% of
        decisions.
      </p>
      <p className="muted gt-hint">
        Stored: {stats.traces} {stats.traces === 1 ? "trace" : "traces"},{" "}
        {mb(stats.tracesBytes)} of {mb(stats.maxBytes)}, kept {stats.maxDays}{" "}
        days.
      </p>
      {overrides.map(([agent, mode]) => (
        <p key={agent} className="gt-override">
          <span>{agent}</span>
          <select
            aria-label={`Recording for ${agent}`}
            value={mode}
            onChange={(e) =>
              save({
                default: settings.default,
                agents: { ...settings.agents, [agent]: e.target.value as Mode },
              })
            }
          >
            {MODES.map((m) => (
              <option key={m.id} value={m.id}>
                {m.label}
              </option>
            ))}
          </select>
          <button
            type="button"
            className="btn ghost sm"
            onClick={() => {
              const { [agent]: _, ...rest } = settings.agents;
              save({ default: settings.default, agents: rest });
            }}
          >
            Remove override for {agent}
          </button>
        </p>
      ))}
      {free.length > 0 && (
        <label className="gt-add">
          Add an agent override
          <select
            value=""
            onChange={(e) =>
              e.target.value &&
              save({
                default: settings.default,
                agents: {
                  ...settings.agents,
                  [e.target.value]: settings.default,
                },
              })
            }
          >
            <option value="">Pick an agent</option>
            {free.map((a) => (
              <option key={a} value={a}>
                {a}
              </option>
            ))}
          </select>
        </label>
      )}
      {saved && (
        <p role="status" className="muted">
          Saved.
        </p>
      )}
      {error && (
        <p role="alert" className="gt-note bad">
          Could not save: {error}.
        </p>
      )}
    </section>
  );
}

import { type KeyboardEvent, useEffect, useRef, useState } from "react";
import { api } from "../../api.ts";
import { type EvalLabellingSettings, money } from "../../evals.ts";
import { LABELLER } from "./labelItem.tsx";

type Props = {
  settings: EvalLabellingSettings;
  spentUsd: number;
  queued: number;
  /** The settings as the server has them after a change. */
  onSaved: (settings: EvalLabellingSettings) => void;
};

/** Automatic labelling: the switch, today's spend against the cap, and the limits. */
export function LabellerBar({ settings, spentUsd, queued, onSaved }: Props) {
  const { enabled, maxRunning, taskUsd, dailyUsd } = settings;
  const [form, setForm] = useState<"confirm" | "limits" | null>(null);
  const [error, setError] = useState("");
  const toggle = useRef<HTMLButtonElement>(null);
  const yes = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (form === "confirm") yes.current?.focus();
  }, [form]);
  const save = (patch: Partial<EvalLabellingSettings>) => {
    setError("");
    setForm(null);
    api
      .putLabellingSettings(patch)
      .then(onSaved)
      .catch((e: unknown) =>
        setError(e instanceof Error ? e.message : String(e)),
      );
  };
  const close = () => {
    setForm(null);
    toggle.current?.focus();
  };
  const limits = useRef<HTMLButtonElement>(null);
  const closeLimits = () => {
    setForm(null);
    limits.current?.focus();
  };
  const escapeLimits = (e: KeyboardEvent) => {
    if (e.key === "Escape" && form === "limits") closeLimits();
  };
  const full = spentUsd >= dailyUsd;
  return (
    <section className="ev-lb-bar" aria-label="Automatic labelling">
      <div className="ev-lb-row">
        <span className="ev-lb-switch">
          <button
            ref={toggle}
            type="button"
            role="switch"
            aria-checked={enabled}
            aria-label="Automatic labelling"
            className="ev-lb-toggle"
            onClick={() => {
              if (enabled) save({ enabled: false });
              else setForm("confirm");
            }}
          >
            <span className="ev-lb-track" aria-hidden="true" />
            Automatic labelling
          </button>
          <span aria-hidden="true">{enabled ? "On" : "Off"}</span>
        </span>
        <span className="ev-lb-spend">
          <span>
            Today <strong>{money(spentUsd)}</strong> of {money(dailyUsd)}
          </span>
          {/* biome-ignore lint/a11y/useSemanticElements: a meter element cannot take the fill and warn styles */}
          <span
            role="meter"
            aria-label="Spent today, US dollars"
            aria-valuemin={0}
            aria-valuemax={dailyUsd}
            aria-valuenow={Math.min(spentUsd, dailyUsd)}
            className={`ev-lb-meter${full ? " full" : ""}`}
          >
            <span
              style={{
                width: `${Math.min(100, (spentUsd / dailyUsd) * 100)}%`,
              }}
            />
          </span>
        </span>
        <span>
          {maxRunning} at once · up to {money(taskUsd)} per item
        </span>
        <button
          ref={limits}
          type="button"
          className="btn ghost sm ev-lb-limits-btn"
          onKeyDown={escapeLimits}
          aria-expanded={form === "limits"}
          onClick={() => setForm(form === "limits" ? null : "limits")}
        >
          Change limits
        </button>
      </div>
      {form === "confirm" && (
        // biome-ignore lint/a11y/noStaticElementInteractions: Escape cancels from any of its buttons
        <div
          className="ev-lb-confirm"
          onKeyDown={(e) => {
            if (e.key === "Escape") close();
          }}
        >
          <p>
            <strong>Turn on automatic labelling?</strong> {LABELLER} starts on
            the {queued} queued item{queued === 1 ? "" : "s"}, {maxRunning} at
            once, up to {money(taskUsd)} each. It stops for the day at{" "}
            <strong>{money(dailyUsd)}</strong>.
          </p>
          <div className="ev-qitem-actions">
            <button
              ref={yes}
              type="button"
              className="btn primary"
              onClick={() => {
                save({ enabled: true });
                toggle.current?.focus();
              }}
            >
              Turn on, up to {money(dailyUsd)} a day
            </button>
            <button type="button" className="btn secondary" onClick={close}>
              Cancel
            </button>
            <button
              type="button"
              className="btn ghost"
              onClick={() => {
                setForm("limits");
                limits.current?.focus();
              }}
            >
              Change limits
            </button>
          </div>
        </div>
      )}
      {form === "limits" && (
        <form
          className="ev-lb-form"
          aria-label="Limits"
          onKeyDown={escapeLimits}
          onSubmit={(e) => {
            e.preventDefault();
            const f = new FormData(e.currentTarget);
            save({
              maxRunning: Number(f.get("maxRunning")),
              taskUsd: Number(f.get("taskUsd")),
              dailyUsd: Number(f.get("dailyUsd")),
            });
            limits.current?.focus();
          }}
        >
          <label>
            <span>At once</span>
            <select
              className="ev-lb-field"
              name="maxRunning"
              defaultValue={maxRunning}
            >
              {[...new Set([1, 2, 3, 4, maxRunning])]
                .sort((a, b) => a - b)
                .map((n) => (
                  <option key={n} value={n}>
                    {n}
                  </option>
                ))}
            </select>
          </label>
          {(
            [
              ["taskUsd", "Per item ($)", taskUsd],
              ["dailyUsd", "Per day ($)", dailyUsd],
            ] as const
          ).map(([name, words, value]) => (
            <label key={name}>
              <span>{words}</span>
              <input
                className="ev-lb-field"
                name={name}
                type="number"
                autoComplete="off"
                inputMode="decimal"
                min="0.01"
                step="0.01"
                required
                defaultValue={value}
              />
            </label>
          ))}
          <button type="submit" className="btn primary">
            Save limits
          </button>
          <button type="button" className="btn secondary" onClick={closeLimits}>
            Cancel
          </button>
        </form>
      )}
      {error && (
        <p className="ev-qitem-error" role="alert">
          {`Couldn't change the setting: ${error}.`}
        </p>
      )}
      {full && (
        <p className="ev-lb-cap">
          <strong>Today's cap is reached.</strong>
          {enabled &&
            ` The ${queued} queued item${queued === 1 ? " waits" : "s wait"} until tomorrow, or until you raise the cap.`}
        </p>
      )}
    </section>
  );
}

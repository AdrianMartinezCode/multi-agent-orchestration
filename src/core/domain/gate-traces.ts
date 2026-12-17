// Which gate decisions keep a trace (ADR 0149): a mode per agent over a default.

import type { GateDecision } from "./gate.ts";

/** No trace, a trace of every decision that is not an allow, or of all. */
export type Mode = "off" | "non_allow" | "all";

export type TraceSettings = {
  default: Mode;
  agents: Record<string, Mode>;
};

export const MODES: readonly Mode[] = ["off", "non_allow", "all"];

export const DEFAULT_TRACE_SETTINGS: TraceSettings = {
  default: "non_allow",
  agents: {},
};

const isMode = (v: unknown): v is Mode => MODES.includes(v as Mode);

/** The settings in `value`, or throws what is wrong; a missing field takes its default. */
export function parseTraceSettings(value: unknown): TraceSettings {
  if (typeof value !== "object" || value === null || Array.isArray(value)) {
    throw new Error("trace settings must be an object");
  }
  const { default: mode, agents } = value as Record<string, unknown>;
  if (mode !== undefined && !isMode(mode)) {
    throw new Error(`unknown trace mode '${String(mode)}'`);
  }
  if (
    agents !== undefined &&
    (typeof agents !== "object" || agents === null || Array.isArray(agents))
  ) {
    throw new Error("trace settings 'agents' must be an object");
  }
  const out: Record<string, Mode> = {};
  for (const [id, m] of Object.entries(agents ?? {})) {
    if (!isMode(m))
      throw new Error(`unknown trace mode '${String(m)}' for ${id}`);
    out[id] = m;
  }
  return { default: mode ?? DEFAULT_TRACE_SETTINGS.default, agents: out };
}

/** The mode for `agent`: its own, else the default. */
export function modeFor(settings: TraceSettings, agent: string): Mode {
  return settings.agents[agent] ?? settings.default;
}

/** Whether a decision gets a trace under `mode`. */
export function shouldTrace(mode: Mode, decision: GateDecision): boolean {
  return mode === "all" || (mode === "non_allow" && decision !== "allow");
}

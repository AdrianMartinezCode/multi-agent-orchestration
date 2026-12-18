// Outside event sources from `config/events.json` (ADR 0038) and each
// agent's `agents/<id>/events.json` (ADR 0085): the rules. Each bad entry is
// reported and skipped; the rest still load. The files are read in
// adapters/definitions/sources.ts.
import { qualified } from "./plugin-ids.ts";
import type { AgentId } from "./types.ts";

export type Webhook = { name: string; to: AgentId; secret: string };

export type Schedule = {
  name: string;
  to: AgentId;
  body: string;
  every: { n: number; unit: "m" | "h" | "d" };
  /** Local `HH:MM`, only for day schedules. */
  at?: { hour: number; minute: number };
};

export type Sources = {
  webhooks: Map<string, Webhook>;
  schedules: Schedule[];
  /** One line per skipped entry or file problem. */
  errors: string[];
};

/** An event's own name and an agent's folder name: always plain. */
export const EVENT_NAME = /^[\w-]+$/;
/** An event's `to`: an agent's id, plain or `<plugin>.<name>` (ADR 0154). */
const AGENT_ID = qualified("[\\w-]+");
const EVERY = /^([1-9]\d*)([mhd])$/;
const AT = /^([01]\d|2[0-3]):([0-5]\d)$/;

/**
 * The agent and own name of an agent's event (`audio.mixer.tick` is agent
 * `audio.mixer`, name `tick`). The own name is plain, so the split is at the last dot.
 */
export function splitEventName(full: string): { agent: string; name: string } {
  const dot = full.lastIndexOf(".");
  return { agent: full.slice(0, dot), name: full.slice(dot + 1) };
}

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

/** One parsed events file into `sources`; with `agent`, its own file (ADR 0085). */
export function parseSources(
  raw: unknown,
  path: string,
  env: NodeJS.ProcessEnv,
  sources: Sources,
  agent?: AgentId,
): void {
  if (!isObject(raw)) {
    sources.errors.push(`${path}: must be an object`);
    return;
  }
  // An agent's own entry wakes that agent and is named after it.
  const scoped = (name: string, entry: unknown): [string, unknown] | string => {
    if (agent === undefined) return [name, entry];
    if (!EVENT_NAME.test(name)) return "name must be letters, digits, _ or -";
    if (isObject(entry) && entry.to !== undefined) {
      return '"to" is not allowed: an agent\'s events wake that agent';
    }
    return [
      `${agent}.${name}`,
      isObject(entry) ? { ...entry, to: agent } : entry,
    ];
  };
  const section = (key: string) => {
    const value = raw[key] ?? {};
    if (isObject(value)) return Object.entries(value);
    sources.errors.push(`${path}: "${key}" must be an object`);
    return [];
  };
  for (const [local, value] of section("webhooks")) {
    const problem = (why: string) =>
      sources.errors.push(`${path}: webhooks.${local} skipped: ${why}`);
    const named = scoped(local, value);
    if (typeof named === "string") {
      problem(named);
      continue;
    }
    const [name, entry] = named;
    if (agent === undefined && !EVENT_NAME.test(name))
      problem("name must be letters, digits, _ or -");
    else if (
      !isObject(entry) ||
      typeof entry.to !== "string" ||
      !AGENT_ID.test(entry.to)
    )
      problem('"to" must be an agent id');
    else if (typeof entry.secretEnv !== "string" || !entry.secretEnv)
      problem('"secretEnv" must name an environment variable');
    else if (!env[entry.secretEnv])
      problem(`environment variable ${entry.secretEnv} is not set`);
    else
      sources.webhooks.set(name, {
        name,
        to: entry.to,
        secret: env[entry.secretEnv] as string,
      });
  }
  for (const [local, value] of section("schedules")) {
    const named = scoped(local, value);
    const schedule =
      typeof named === "string" ? named : parseSchedule(...named, agent);
    if (typeof schedule === "string") {
      sources.errors.push(`${path}: schedules.${local} skipped: ${schedule}`);
    } else {
      sources.schedules.push(schedule);
    }
  }
}

/** The schedule, or why it is invalid. */
function parseSchedule(
  name: string,
  entry: unknown,
  agent?: AgentId,
): Schedule | string {
  // An agent's own name is already checked and scoped (`<agent>.<name>`).
  if (agent === undefined && !EVENT_NAME.test(name))
    return "name must be letters, digits, _ or -";
  if (!isObject(entry)) return "must be an object";
  if (typeof entry.to !== "string" || !AGENT_ID.test(entry.to))
    return '"to" must be an agent id';
  if (typeof entry.body !== "string" || !entry.body.trim())
    return '"body" must be a non-empty string';
  const every = typeof entry.every === "string" && EVERY.exec(entry.every);
  if (!every) return '"every" must look like 15m, 2h or 1d';
  const unit = every[2] as Schedule["every"]["unit"];
  const schedule: Schedule = {
    name,
    to: entry.to,
    body: entry.body,
    every: { n: Number(every[1]), unit },
  };
  if (entry.at === undefined) return schedule;
  const at = typeof entry.at === "string" && AT.exec(entry.at);
  if (!at) return '"at" must be HH:MM';
  if (unit !== "d") return '"at" is only for day schedules (every: Nd)';
  return { ...schedule, at: { hour: Number(at[1]), minute: Number(at[2]) } };
}

// Outside event sources from `config/events.json` (ADR 0038) and each
// agent's `agents/<id>/events.json` (ADR 0085). Each bad entry is reported
// and skipped; the rest still load.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import type { AgentId } from "../core/domain/types.ts";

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

const NAME = /^[\w-]+$/;
const EVERY = /^([1-9]\d*)([mhd])$/;
const AT = /^([01]\d|2[0-3]):([0-5]\d)$/;

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

/** No file means no sources. Secrets come from `env`, never from the file. */
export function loadSources(
  path: string,
  env: NodeJS.ProcessEnv = process.env,
): Sources {
  const sources: Sources = { webhooks: new Map(), schedules: [], errors: [] };
  readSources(path, env, sources);
  return sources;
}

/**
 * Adds every agent's `events.json` to `sources` (ADR 0085): entries have no
 * `to` (they wake that agent) and are named `<agent>.<name>`. Only folders
 * with an `agent.md` are read.
 */
export function addAgentSources(
  sources: Sources,
  agentsDir: string,
  env: NodeJS.ProcessEnv = process.env,
): Sources {
  let ids: string[] = [];
  try {
    ids = readdirSync(agentsDir, { withFileTypes: true })
      .filter(
        (e) =>
          e.isDirectory() &&
          existsSync(join(agentsDir, e.name, "agent.md")) &&
          existsSync(join(agentsDir, e.name, "events.json")),
      )
      .map((e) => e.name)
      .sort();
  } catch {
    return sources;
  }
  for (const id of ids) {
    const path = join(agentsDir, id, "events.json");
    if (!NAME.test(id)) {
      sources.errors.push(`${path}: agent id must be letters, digits, _ or -`);
      continue;
    }
    readSources(path, env, sources, id);
  }
  return sources;
}

/** One events file into `sources`; with `agent`, its own file (ADR 0085). */
function readSources(
  path: string,
  env: NodeJS.ProcessEnv,
  sources: Sources,
  agent?: AgentId,
): void {
  if (!existsSync(path)) return;
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(path, "utf8"));
  } catch (err) {
    sources.errors.push(`${path}: ${(err as Error).message}`);
    return;
  }
  if (!isObject(raw)) {
    sources.errors.push(`${path}: must be an object`);
    return;
  }
  // An agent's own entry wakes that agent and is named after it.
  const scoped = (name: string, entry: unknown): [string, unknown] | string => {
    if (agent === undefined) return [name, entry];
    if (!NAME.test(name)) return "name must be letters, digits, _ or -";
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
    if (agent === undefined && !NAME.test(name))
      problem("name must be letters, digits, _ or -");
    else if (
      !isObject(entry) ||
      typeof entry.to !== "string" ||
      !NAME.test(entry.to)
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
  if (agent === undefined && !NAME.test(name))
    return "name must be letters, digits, _ or -";
  if (!isObject(entry)) return "must be an object";
  if (typeof entry.to !== "string" || !NAME.test(entry.to))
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

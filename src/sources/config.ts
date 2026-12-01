// Outside event sources from `config/events.json` (ADR 0038). Each bad entry
// is reported and skipped; the rest still load.
import { existsSync, readFileSync } from "node:fs";
import type { AgentId } from "../types.ts";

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
  if (!existsSync(path)) return sources;
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(path, "utf8"));
  } catch (err) {
    sources.errors.push(`${path}: ${(err as Error).message}`);
    return sources;
  }
  if (!isObject(raw)) {
    sources.errors.push(`${path}: must be an object`);
    return sources;
  }
  const section = (key: string) => {
    const value = raw[key] ?? {};
    if (isObject(value)) return Object.entries(value);
    sources.errors.push(`${path}: "${key}" must be an object`);
    return [];
  };
  for (const [name, entry] of section("webhooks")) {
    const problem = (why: string) =>
      sources.errors.push(`${path}: webhooks.${name} skipped: ${why}`);
    if (!NAME.test(name)) problem("name must be letters, digits, _ or -");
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
  for (const [name, entry] of section("schedules")) {
    const schedule = parseSchedule(name, entry);
    if (typeof schedule === "string") {
      sources.errors.push(`${path}: schedules.${name} skipped: ${schedule}`);
    } else {
      sources.schedules.push(schedule);
    }
  }
  return sources;
}

/** The schedule, or why it is invalid. */
function parseSchedule(name: string, entry: unknown): Schedule | string {
  if (!NAME.test(name)) return "name must be letters, digits, _ or -";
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

import { createContext, useContext } from "react";
import type { AgentCard, PluginView, TeamView } from "./wire.ts";

// What the page knows of outside project plugins (ADR 0154, epic E5). Pure
// helpers over `GET /api/plugins`, so the components stay small.

/** `GET /api/plugins` as the page holds it: none until it answers, or why it did not. */
export type PluginsLoad =
  | { status: "loading" }
  | { status: "failed"; reason: string }
  | { status: "ready"; plugins: PluginView[] };

export const PluginsContext = createContext<PluginView[]>([]);

/** The plugin with `id`, when the listing is loaded and has it. */
export const usePlugin = (id: string): PluginView | undefined =>
  useContext(PluginsContext).find((p) => p.id === id);

/** The plugin an agent id belongs to: `audio.mixer` is of `audio`, `lead` of none. */
export function pluginOfAgent(
  id: string,
  agents: Pick<AgentCard, "id" | "plugin">[],
): string | undefined {
  return agents.find((a) => a.id === id)?.plugin;
}

/** The plugin a task's agent is of; for a task sent to a team, the team's. */
export function taskPlugin(
  task: { agent: string; team?: string | undefined },
  agents: Pick<AgentCard, "id" | "plugin">[],
  teams: Pick<TeamView, "id" | "plugin">[],
): string | undefined {
  return (
    pluginOfAgent(task.agent, agents) ??
    teams.find((t) => t.id === task.team)?.plugin
  );
}

export type PluginState = "broken" | "errors" | "off" | "code-off" | "loaded";

/** A load error that is only the plugin's code not being trusted: the code-off notice says it. */
const isCodeOffError = (p: PluginView, file: string): boolean =>
  p.codeOff.some(
    (id) => file.split(/[/\\]/).at(-2) === id.slice(p.id.length + 1),
  );

/** The errors to list as errors: those of code that is off belong to the code-off notice. */
export const shownErrors = (p: PluginView) =>
  p.errors.filter((e) => !isCodeOffError(p, e.file));

/** The state words in order: broken, has errors, off, code off, loaded. */
export function pluginState(p: PluginView): PluginState {
  const errors = shownErrors(p);
  if (p.broken || (p.agents.length === 0 && errors.length > 0)) return "broken";
  if (errors.length > 0) return "errors";
  if (!p.enabled) return "off";
  if (p.codeOff.length > 0) return "code-off";
  return "loaded";
}

/** The word shown for a state; colour never stands alone. */
export function stateWord(p: PluginView): string {
  const state = pluginState(p);
  if (state === "errors") {
    const n = shownErrors(p).length;
    return `${n} error${n === 1 ? "" : "s"}`;
  }
  return state === "code-off" ? "code off" : state;
}

export const stateTone = (p: PluginView): "ok" | "warn" | "bad" | "neutral" =>
  ({
    broken: "bad",
    errors: "bad",
    off: "neutral",
    "code-off": "warn",
    loaded: "ok",
  })[pluginState(p)] as "ok" | "warn" | "bad" | "neutral";

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? "" : "s"}`;

/**
 * The head's second fact: version and agents, or what to do about a plugin that is off.
 * `shown` is the number of its agent cards on the page, code-off placeholders
 * included: the one count the head, the group and the index all use.
 */
export function metaText(p: PluginView, shown = p.agents.length): string {
  const state = pluginState(p);
  if (!p.enabled) {
    return `turned off · run \`pnpm cli plugins enable ${p.id}\``;
  }
  if (state === "broken") return "no agents loaded";
  return [p.version && `v${p.version}`, plural(shown, "agent")]
    .filter(Boolean)
    .join(" · ");
}

/** The index's short word after the count: the cards shown, as `metaText` counts them. */
export function indexWord(p: PluginView, shown = p.agents.length): string {
  const state = pluginState(p);
  if (state === "loaded" || state === "errors") return String(shown);
  if (state === "code-off") return `${shown} · code off`;
  return state;
}

/** Why the code is off: it changed after it was trusted, or it never was. */
export const codeOffStale = (p: PluginView) => p.trust === "stale";

/** A load error as one line: `<file relative to repo>` · field: problem. */
export function issueLine(
  p: PluginView,
  e: { file: string; field: string | null; problem: string },
): { file: string; text: string } {
  const prefix = `${p.path.replace(/\/+$/, "")}/`;
  // The server may have made the registry's path absolute: cut at the repo's own path.
  const at = e.file.indexOf(prefix);
  const file = at >= 0 ? e.file.slice(at + prefix.length) : e.file;
  return { file, text: `${e.field ? ` · ${e.field}` : ""}: ${e.problem}` };
}

/**
 * The plugin an agent id is of, from the plugins listing alone: one that lists
 * it, or whose `<plugin>.` prefix it carries (core ids are bare, ADR 0154), so
 * an agent of a plugin that is off still shows where it came from in history.
 */
export function pluginOfId(
  id: string,
  plugins: Pick<PluginView, "id" | "agents" | "codeOff">[],
): string | undefined {
  return (
    plugins.find((p) => p.agents.includes(id) || p.codeOff.includes(id)) ??
    plugins.find((p) => id.startsWith(`${p.id}.`))
  )?.id;
}

/** `pluginOfId` over the page's plugins listing. */
export const useAgentPlugin = (id: string): string | undefined =>
  pluginOfId(id, useContext(PluginsContext));

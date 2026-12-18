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

/**
 * The index's count before the state: the cards shown, as `metaText` counts
 * them. None for a plugin that loads no agents (broken, off): the state says it.
 */
export function indexCount(
  p: PluginView,
  shown = p.agents.length,
): string | null {
  const state = pluginState(p);
  return state === "broken" || state === "off" ? null : String(shown);
}

/** Why the code is off: it changed after it was trusted, or it never was. */
export const codeOffStale = (p: PluginView) => p.trust === "stale";

/** The exact CLI line for a change to plugin `id` (ADR 0154: the page only shows it). */
export const pluginCommand = (action: string, target: string): string =>
  `pnpm cli plugins ${action} ${target}`;

/** The error that says the manifest's id is not the one the plugin was registered under. */
export const isIdMismatch = (
  p: PluginView,
  e: { file: string; field: string | null },
): boolean =>
  p.manifestId !== null && e.field === "id" && e.file.endsWith("plugin.md");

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

/** Whether the plugin needs the human: it is broken, has errors, or has code off. */
export const needsFix = (p: PluginView): boolean =>
  ["broken", "errors", "code-off"].includes(pluginState(p));

/** What the nav counts: every plugin, and those that need fixing. */
export const pluginCounts = (plugins: PluginView[]) => ({
  total: plugins.length,
  toFix: plugins.filter(needsFix).length,
});

/** The list's order: plugins to fix first, then by id. */
export const sortPlugins = (plugins: PluginView[]): PluginView[] =>
  [...plugins].sort(
    (a, b) =>
      Number(needsFix(b)) - Number(needsFix(a)) || a.id.localeCompare(b.id),
  );

/** Plugins whose id, name or path holds `query` (case does not matter). */
export function searchPlugins(
  plugins: PluginView[],
  query: string,
): PluginView[] {
  const q = query.trim().toLowerCase();
  if (q === "") return plugins;
  return plugins.filter((p) =>
    [p.id, p.name ?? "", p.path].some((s) => s.toLowerCase().includes(q)),
  );
}

/** A list row's second line, after the state: what loads, or why nothing does. */
export function summaryText(p: PluginView): string {
  const state = pluginState(p);
  const n = shownErrors(p).length;
  if (state === "off") return "turned off";
  if (state === "broken") {
    return ["no agents loaded", n > 0 && plural(n, "error")]
      .filter(Boolean)
      .join(" · ");
  }
  if (state === "code-off") {
    const total = p.agents.length + p.codeOff.length;
    return `${plural(total, "agent")}, ${p.codeOff.length} off`;
  }
  const parts = [
    ["agent", p.agents.length],
    ["team", p.teams.length],
    ["workflow", p.workflows.length],
  ]
    .filter(([, count]) => count !== 0)
    .map(([word, count]) => plural(count as number, word as string));
  if (state === "errors") parts.push(plural(n, "error"));
  return parts.length > 0 ? parts.join(" · ") : "nothing loaded";
}

/** What the Trust fact says and the command that changes it. */
export function trustFact(p: PluginView): {
  text: string;
  label: string;
  command: string;
} {
  if (p.trust === "current") {
    return {
      text: "Trusted: its code runs",
      label: "To stop its code:",
      command: pluginCommand("untrust", p.id),
    };
  }
  return {
    text:
      p.trust === "stale"
        ? "Changed since trusted: its code does not run"
        : "Not trusted: its code does not run",
    label: p.trust === "stale" ? "To trust the new code:" : "To run its code:",
    command: pluginCommand("trust", p.id),
  };
}

/** What the Loading fact says and the command that changes it. */
export const loadingFact = (p: PluginView) =>
  p.enabled
    ? {
        text: "On",
        label: "To stop loading it:",
        command: pluginCommand("disable", p.id),
      }
    : {
        text: "Off",
        label: "To load it again:",
        command: pluginCommand("enable", p.id),
      };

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

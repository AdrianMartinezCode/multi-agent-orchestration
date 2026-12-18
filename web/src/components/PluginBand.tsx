import { useEffect, useState } from "react";
import {
  codeOffStale,
  isIdMismatch,
  issueLine,
  metaText,
  pluginCommand,
  pluginState,
  shownErrors,
  stateTone,
  stateWord,
} from "../plugins.ts";
import type { PluginView } from "../wire.ts";
import { OriginChip } from "./OriginChip.tsx";

/** A plugin's state as a dot and a word, like `Status`; colour never stands alone. */
export function PluginStatus({ plugin }: { plugin: PluginView }) {
  return (
    <span className={`status plugin-state tone-${stateTone(plugin)}`}>
      <span className="dot" aria-hidden="true" />
      {stateWord(plugin)}
    </span>
  );
}

/** The head of a plugin's band: chip, name, version and agents, state, and where its repo is. */
export function PluginHead({
  id,
  plugin,
  heading,
  shown,
}: {
  id: string;
  /** Unset until `/api/plugins` answers: the head then names the id only. */
  plugin: PluginView | undefined;
  heading: string;
  /** The agent cards the band shows, the count every place gives. */
  shown: number;
}) {
  return (
    <div className="plugin-head">
      <OriginChip plugin={id} size="lg" link />
      <h3 id={heading} tabIndex={-1}>
        {plugin?.name ?? id}
      </h3>
      {plugin && <span className="meta">{metaText(plugin, shown)}</span>}
      {plugin && <PluginStatus plugin={plugin} />}
      {plugin && <span className="repo">{plugin.path}</span>}
    </div>
  );
}

/** A command to run in a terminal: one line, selected whole by a click, scrolling sideways when long. */
export const Cmd = ({ children }: { children: string }) => (
  <code className="cmd">{children}</code>
);

/** "Editor", "Editor and Mixer", "Editor, Mixer and Lead": an agent's short name from its id. */
function namesOf(plugin: string, ids: string[]): string {
  const names = ids.map((id) => {
    const short = id.startsWith(`${plugin}.`)
      ? id.slice(plugin.length + 1)
      : id;
    return short.charAt(0).toUpperCase() + short.slice(1);
  });
  return names.length < 2
    ? names.join("")
    : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;
}

/** The notice of a plugin whose code is not trusted: which agents are off, and the one command. */
function CodeOffNotice({ plugin }: { plugin: PluginView }) {
  const off = plugin.codeOff;
  const n = off.length;
  const ids = off.map((id, i) => (
    <span key={id}>
      {i > 0 && ", "}
      <code>{id}</code>
    </span>
  ));
  const runs = plugin.agents.length;
  return (
    <div className="notice warn">
      {codeOffStale(plugin) ? (
        <p>
          <strong>Its code changed after you trusted it.</strong> {ids}{" "}
          {n === 1 ? "is" : "are"} off until you trust it again.
        </p>
      ) : (
        <p>
          <strong>
            {n} agent{n === 1 ? " is" : "s are"} off until you trust its code:
          </strong>{" "}
          {ids}.
          {runs > 0 &&
            ` ${namesOf(plugin.id, plugin.agents)} ${runs === 1 ? "runs" : "run"}.`}
        </p>
      )}
      <p>
        Run <Cmd>{pluginCommand("trust", plugin.id)}</Cmd>
      </p>
    </div>
  );
}

/** The errors notice: one line per file, the id fix when the manifest's id differs, and the way to list them. */
function ErrorsNotice({
  plugin,
  alert,
}: {
  plugin: PluginView;
  alert: boolean;
}) {
  const errors = shownErrors(plugin);
  const n = errors.length;
  const word = `${n} error${n === 1 ? "" : "s"}`;
  const mismatch = errors.some((e) => isIdMismatch(plugin, e));
  return (
    <div className="notice bad" {...(alert && { role: "alert" })}>
      <p>
        <strong>
          {pluginState(plugin) === "broken"
            ? `Can't load this plugin. ${word}.`
            : `${word} in this plugin.`}
        </strong>
      </p>
      <ul>
        {errors.map((e) => {
          const line = issueLine(plugin, e);
          return (
            <li key={`${e.file}|${e.field}|${e.problem}`}>
              <span className="file">{line.file}</span>
              {isIdMismatch(plugin, e) ? (
                <>
                  {" · id: the manifest says "}
                  <code>{plugin.manifestId}</code>
                  {", but this plugin is registered as "}
                  <code>{plugin.id}</code>.
                </>
              ) : (
                line.text
              )}
            </li>
          );
        })}
      </ul>
      {mismatch && (
        <div className="fix">
          <p>To fix the id, either:</p>
          <ul>
            <li>
              Set <code>id: {plugin.id}</code> in{" "}
              <code>.agentbus/plugin.md</code>, or
            </li>
            <li>
              Register it again under its new id:
              <Cmd>{pluginCommand("remove", plugin.id)}</Cmd> then{" "}
              <Cmd>{pluginCommand("add", plugin.path)}</Cmd>
            </li>
          </ul>
        </div>
      )}
      <p>
        Fix the files and this page updates by itself. To list the errors in a
        terminal: <Cmd>{pluginCommand("validate", plugin.id)}</Cmd>
      </p>
    </div>
  );
}

/**
 * What is wrong with the plugin, in words: the files that do not load, then
 * the code that is off, said once, with the command that changes each.
 * `showOff` adds the neutral "Turned off" notice (the plugin's own page).
 */
export function PluginNotices({
  plugin,
  showOff = false,
}: {
  plugin: PluginView;
  showOff?: boolean;
}) {
  // An error notice is announced when it appears, not on every live refresh.
  const [first, setFirst] = useState(true);
  useEffect(() => setFirst(false), []);
  const state = pluginState(plugin);
  return (
    <>
      {state === "broken" && plugin.broken && (
        <div className="notice bad" {...(first && { role: "alert" })}>
          <p>
            <strong>Can't load this plugin:</strong> {plugin.broken}
          </p>
          <p>
            If you moved it, register it from its new place:{" "}
            <Cmd>{pluginCommand("remove", plugin.id)}</Cmd> then{" "}
            <Cmd>{pluginCommand("add", "<new path>")}</Cmd>
          </p>
        </div>
      )}
      {(state === "errors" || (state === "broken" && !plugin.broken)) && (
        <ErrorsNotice plugin={plugin} alert={first} />
      )}
      {plugin.enabled && plugin.codeOff.length > 0 && (
        <CodeOffNotice plugin={plugin} />
      )}
      {showOff && state === "off" && (
        <div className="notice off">
          <p>
            <strong>Turned off.</strong> Its agents, teams and workflows are not
            loaded.
          </p>
          <p>
            Run <Cmd>{pluginCommand("enable", plugin.id)}</Cmd>
          </p>
        </div>
      )}
    </>
  );
}

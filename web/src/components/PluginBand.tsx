import {
  codeOffStale,
  issueLine,
  metaText,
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
      <OriginChip plugin={id} size="lg" />
      <h3 id={heading} tabIndex={-1}>
        {plugin?.name ?? id}
      </h3>
      {plugin && <span className="meta">{metaText(plugin, shown)}</span>}
      {plugin && <PluginStatus plugin={plugin} />}
      {plugin && <span className="repo">{plugin.path}</span>}
    </div>
  );
}

/** What is wrong with the plugin, in words: the code that is off, then the files that do not load. */
export function PluginNotices({ plugin }: { plugin: PluginView }) {
  const state = pluginState(plugin);
  const errors = shownErrors(plugin);
  const n = errors.length;
  const remove = (
    <p>
      Fix the files, then the page updates by itself. To take it off this
      server, run <code>pnpm cli plugins remove {plugin.id}</code>.
    </p>
  );
  return (
    <>
      {state === "broken" && plugin.broken && (
        <div className="notice bad">
          <p>
            <strong>Can't load this plugin:</strong> {plugin.broken}
          </p>
          {remove}
        </div>
      )}
      {(state === "errors" || (state === "broken" && !plugin.broken)) && (
        <div className="notice bad">
          <p>
            <strong>
              {state === "broken"
                ? `Can't load this plugin. ${n} error${n === 1 ? "" : "s"}:`
                : `${n} error${n === 1 ? "" : "s"} in this plugin:`}
            </strong>
          </p>
          <ul>
            {errors.map((e) => {
              const line = issueLine(plugin, e);
              return (
                <li key={`${e.file}|${e.field}|${e.problem}`}>
                  <span className="file">{line.file}</span>
                  {line.text}
                </li>
              );
            })}
          </ul>
          {remove}
        </div>
      )}
      {plugin.enabled && plugin.codeOff.length > 0 && (
        <div className="notice warn">
          <p>
            <strong>
              {codeOffStale(plugin)
                ? "Code off: its code changed since you trusted it."
                : "Code off: you have not trusted its code yet."}
            </strong>{" "}
            {plugin.codeOff.join(", ")} does not run until you{" "}
            {codeOffStale(plugin) ? "trust the new code" : "do"}. Run{" "}
            <code>pnpm cli plugins trust {plugin.id}</code> in a terminal.
          </p>
        </div>
      )}
    </>
  );
}

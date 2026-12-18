import { useEffect, useRef, useState } from "react";
import {
  type PluginsLoad,
  pluginCommand,
  searchPlugins,
  sortPlugins,
  summaryText,
} from "../plugins.ts";
import { formatRoute } from "../route.ts";
import type { PluginView, WorkflowListing } from "../wire.ts";
import { ListDetail } from "./ListDetail.tsx";
import { OriginChip } from "./OriginChip.tsx";
import { Cmd, PluginStatus } from "./PluginBand.tsx";
import { PluginDetail } from "./PluginDetail.tsx";

type Props = {
  /** `GET /api/plugins` as the page holds it (live: it reloads on `plugins_changed`). */
  load: PluginsLoad;
  /** The registered id in the address (`/plugins/:id`). */
  selected: string | null;
  /** Picks a plugin, or none; `replace` rewrites the address instead of adding to history. */
  onSelect: (id: string | null, opts?: { replace?: boolean }) => void;
  /** A phone: one pane at a time, so nothing is picked for the human. */
  narrow?: boolean;
  /** `GET /api/workflows`, for each plugin's workflows group (the `plugin` field, ADR 0158); until it loads the group uses the plugin listing's own names. */
  workflows?: WorkflowListing | null | undefined;
};

function Row({
  plugin: p,
  selected,
  onPick,
}: {
  plugin: PluginView;
  selected: boolean;
  onPick: (id: string) => void;
}) {
  return (
    <li>
      <a
        href={formatRoute({ view: "plugins", id: p.id })}
        className={`pl-row${selected ? " selected" : ""}`}
        aria-current={selected ? "page" : undefined}
        onClick={(e) => {
          if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return;
          e.preventDefault();
          onPick(p.id);
        }}
      >
        <span className="pl-row-top">
          <OriginChip plugin={p.id} />
          <span className="pl-name" title={p.name ?? p.id}>
            {p.name ?? p.id}
          </span>
        </span>
        <span className="pl-row-sub">
          <PluginStatus plugin={p} />
          <span className="pl-summary">{summaryText(p)}</span>
        </span>
      </a>
    </li>
  );
}

function ListBody({
  load,
  query,
  selected,
  onPick,
}: {
  load: PluginsLoad;
  query: string;
  selected: string | null;
  onPick: (id: string) => void;
}) {
  if (load.status === "loading") {
    return (
      <div className="pl-skeletons" aria-busy="true">
        {[0, 1, 2].map((i) => (
          <div key={i} className="skeleton" />
        ))}
      </div>
    );
  }
  if (load.status === "failed") {
    return <p className="empty">Could not load plugins.</p>;
  }
  if (load.plugins.length === 0)
    return <p className="empty">No plugins yet.</p>;
  const shown = searchPlugins(sortPlugins(load.plugins), query);
  if (shown.length === 0) {
    return <p className="empty">{`No plugins match “${query.trim()}”.`}</p>;
  }
  return (
    <ul>
      {shown.map((p) => (
        <Row
          key={p.id}
          plugin={p}
          selected={p.id === selected}
          onPick={onPick}
        />
      ))}
    </ul>
  );
}

/** What to show when no plugin is registered: both ways to add one. */
function Empty() {
  return (
    <div className="pl-empty">
      <h2>No plugins yet</h2>
      <p>
        A plugin gives another repo its own agents, teams and workflows on this
        server. It lives in the repo's <code>.agentbus/</code> folder.
      </p>
      <p>
        <strong>From a Claude Code session</strong> connected to agentbus:
      </p>
      <ol>
        <li>
          <code>scaffold_plugin</code> to get the starting files
        </li>
        <li>
          <code>validate_plugin</code> until it shows no errors
        </li>
        <li>
          <code>register_plugin</code> to add it here
        </li>
      </ol>
      <p>
        <strong>From a terminal</strong>, once the repo has{" "}
        <code>.agentbus/plugin.md</code>:
      </p>
      <p>
        <Cmd>{pluginCommand("add", "<repo>")}</Cmd>
      </p>
      <p className="muted">
        The guide: <code>docs/guides/plugins.md</code>. This tab updates by
        itself when a plugin is added.
      </p>
    </div>
  );
}

function Detail({
  load,
  selected,
  headRef,
  workflows,
  onShowAll,
}: {
  load: PluginsLoad;
  selected: string | null;
  headRef: React.RefObject<HTMLHeadingElement | null>;
  workflows?: WorkflowListing | null | undefined;
  onShowAll: () => void;
}) {
  if (load.status === "loading") {
    return <p className="muted pl-note-pane">Loading plugins…</p>;
  }
  if (load.status === "failed") {
    return (
      <p className="pl-note-pane" role="alert">
        Could not load plugins: {load.reason}. The page tries again when it
        reconnects.
      </p>
    );
  }
  if (load.plugins.length === 0) return <Empty />;
  const plugin = load.plugins.find((p) => p.id === selected);
  if (selected !== null && !plugin) {
    return (
      <div className="pl-note-pane">
        <p>
          No plugin <code>{selected}</code> on this server. It may have been
          removed.
        </p>
        <a
          href={formatRoute({ view: "plugins", id: null })}
          onClick={(e) => {
            e.preventDefault();
            onShowAll();
          }}
        >
          Show all plugins
        </a>
      </div>
    );
  }
  if (!plugin) return null;
  return (
    <PluginDetail
      key={plugin.id}
      plugin={plugin}
      headRef={headRef}
      workflows={workflows?.workflows
        .filter((w) => w.plugin === plugin.id)
        .map((w) => w.name)}
    />
  );
}

/** Plugins: the registered ones on the left, the selected one's state, facts and contents on the right (ADR 0158). */
export function PluginsView({
  load,
  selected,
  onSelect,
  narrow = false,
  workflows,
}: Props) {
  const [query, setQuery] = useState("");
  const headRef = useRef<HTMLHeadingElement>(null);
  const picked = useRef(false);
  const plugins = load.status === "ready" ? load.plugins : [];
  const first = sortPlugins(plugins)[0]?.id ?? null;

  // On a wide screen the first plugin is open at once; the address is rewritten, not added to history.
  useEffect(() => {
    if (!narrow && selected === null && first !== null) {
      onSelect(first, { replace: true });
    }
  }, [narrow, selected, first, onSelect]);

  // After a row is picked focus goes to the detail's title, so a keyboard user lands on what they chose.
  useEffect(() => {
    if (picked.current && selected !== null) {
      headRef.current?.focus();
      picked.current = false;
    }
  }, [selected]);

  const pick = (id: string) => {
    picked.current = true;
    onSelect(id);
  };
  const list = (
    <nav className="pl-list" aria-label="Plugins">
      <div className="pl-list-head">
        <input
          type="search"
          className="pl-search"
          aria-label="Search plugins"
          placeholder="Search plugins"
          value={query}
          disabled={load.status === "ready" && load.plugins.length === 0}
          onChange={(e) => setQuery(e.target.value)}
        />
      </div>
      <div className="pl-scroll">
        <ListBody load={load} query={query} selected={selected} onPick={pick} />
      </div>
      {plugins.length > 0 && (
        <p className="pl-foot">
          {plugins.length} plugin{plugins.length === 1 ? "" : "s"}. Add one with{" "}
          <Cmd>{pluginCommand("add", "<repo>")}</Cmd>
        </p>
      )}
    </nav>
  );
  return (
    <ListDetail
      className="plugins-view"
      list={list}
      picked={selected !== null}
      back={{ view: "plugins", id: null }}
      backLabel="Plugins"
      onBack={() => onSelect(null)}
      detail={
        <main className="pl-pane" aria-label="Plugin">
          <Detail
            load={load}
            selected={selected}
            headRef={headRef}
            workflows={workflows}
            onShowAll={() => onSelect(null)}
          />
        </main>
      }
    />
  );
}

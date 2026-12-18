import { type ReactNode, type Ref, useContext, useState } from "react";
import { OpenRouteContext } from "../hooks/openRoute.ts";
import {
  loadingFact,
  pluginCommand,
  shownErrors,
  trustFact,
} from "../plugins.ts";
import type { PluginView } from "../wire.ts";
import { OriginChip } from "./OriginChip.tsx";
import { Cmd, PluginNotices, PluginStatus } from "./PluginBand.tsx";
import { RouteLink } from "./RouteLink.tsx";

/** More than this many items in a group shows this many, then "Show all N". */
const SHOWN = 12;

/** One fact: its label, what it is, and (when a command changes it) what the command does and the command. */
function Fact({
  label,
  children,
  change,
}: {
  label: string;
  children: ReactNode;
  change?: { label: string; command: string };
}) {
  return (
    <div className="pl-fact">
      <dt>{label}</dt>
      <dd>{children}</dd>
      {change && (
        <dd className="pl-fact-cmd">
          <span className="pl-cmd-label">{change.label}</span>
          <Cmd>{change.command}</Cmd>
        </dd>
      )}
    </div>
  );
}

function Facts({ plugin: p }: { plugin: PluginView }) {
  const loading = loadingFact(p);
  const trust = trustFact(p);
  return (
    <section aria-labelledby="pl-facts-h">
      <h3 id="pl-facts-h">Facts</h3>
      <dl className="pl-facts">
        <Fact label="Registered as">
          <code>{p.id}</code>
        </Fact>
        {p.manifestId && (
          <Fact label="Manifest id">
            <code>{p.manifestId}</code>{" "}
            <span className="pl-differs">· differs</span>
          </Fact>
        )}
        <Fact label="Version">{p.version ?? "—"}</Fact>
        <Fact label="Repo">
          <span className="mono pl-path">{p.path}</span>
        </Fact>
        <Fact label="Loading" change={loading}>
          {loading.text}
        </Fact>
        <Fact label="Trust" change={trust}>
          {trust.text}
        </Fact>
        <Fact label="Workspaces">
          {p.workspaces.length > 0 ? (
            <span className="mono">{p.workspaces.join(", ")}</span>
          ) : (
            <>
              <span className="mono">.</span> (the repo)
            </>
          )}
        </Fact>
        <Fact label="Added">{p.addedAt ? p.addedAt.slice(0, 10) : "—"}</Fact>
      </dl>
    </section>
  );
}

/** One group of what a plugin brings: a heading with its count, its chips, or "None.". */
function Group({
  title,
  count,
  items,
  note,
}: {
  title: string;
  count: string;
  items: ReactNode[];
  note?: string;
}) {
  const [all, setAll] = useState(false);
  const shown = all ? items : items.slice(0, SHOWN);
  return (
    <section className="pl-group" aria-label={title}>
      <h4>
        {title} <span className="muted">· {count}</span>
      </h4>
      {items.length === 0 ? (
        <p className="muted pl-none">None.</p>
      ) : (
        <ul className="pl-chips">
          {shown.map((item, i) => (
            // biome-ignore lint/suspicious/noArrayIndexKey: the items are built from one list, in order.
            <li key={i}>{item}</li>
          ))}
        </ul>
      )}
      {items.length > SHOWN && !all && (
        <button
          type="button"
          className="btn ghost sm"
          onClick={() => setAll(true)}
        >
          Show all {items.length}
        </button>
      )}
      {note && items.length > 0 && <p className="muted pl-note">{note}</p>}
    </section>
  );
}

/** The folder names of agents whose files failed to load: `agents/<folder>/…` in an error's file. */
const FAILED_FOLDER = /agents[\\/]([^\\/]+)[\\/][^\\/]+$/;

/** What a plugin brings: agents, teams, workflows, shared skills and rules. */
function Brings({
  plugin: p,
  workflows,
}: {
  plugin: PluginView;
  workflows: string[];
}) {
  const open = useContext(OpenRouteContext);
  const link = (to: Parameters<typeof RouteLink>[0]["to"], text: string) => (
    <RouteLink to={to} onOpen={open} className="pl-chip">
      {text}
    </RouteLink>
  );
  // Agents that failed to load are named after the manifest, which may not be the registered id.
  const prefix = p.manifestId ?? p.id;
  const failed = [
    ...new Set(
      shownErrors(p).flatMap((e) => {
        const folder = FAILED_FOLDER.exec(e.file)?.[1];
        return folder ? [`${prefix}.${folder}`] : [];
      }),
    ),
  ].filter((id) => !p.agents.includes(id) && !p.codeOff.includes(id));
  const agents: ReactNode[] = [
    ...p.agents.map((id) => link({ view: "agents", id }, id)),
    ...p.codeOff.map((id) => (
      <RouteLink
        key={id}
        to={{ view: "agents", id }}
        onOpen={open}
        className="pl-chip off"
      >
        {id} <span className="pl-tag warn">code off</span>
      </RouteLink>
    )),
    ...failed.map((id) => (
      <span key={id} className="pl-chip off">
        {id} <span className="pl-tag bad">not loaded</span>
      </span>
    )),
  ];
  const broken =
    p.broken !== null || (p.agents.length === 0 && failed.length > 0);
  return (
    <section aria-labelledby="pl-brings-h">
      <h3 id="pl-brings-h">What it brings</h3>
      <div className="pl-groups">
        <Group
          title="Agents"
          count={
            broken ? "0 loaded" : String(p.agents.length + p.codeOff.length)
          }
          items={agents}
        />
        <Group
          title="Teams"
          count={String(p.teams.length)}
          items={p.teams.map((id) => link({ view: "agents", id: null }, id))}
        />
        <Group
          title="Workflows"
          count={String(workflows.length)}
          items={workflows.map((name) =>
            link({ view: "workflows", id: name }, name),
          )}
        />
        <Group
          title="Shared skills"
          count={String(p.skills.length)}
          items={p.skills.map((s) => (
            <span key={s} className="pl-chip">
              {s}
            </span>
          ))}
        />
        <Group
          title="Rules"
          count={String(p.rules.length)}
          items={p.rules.map((r) => (
            <span key={r.rule} className="pl-chip">
              <span className="mono">{r.rule}</span>{" "}
              <span className="pl-tag">{r.strength}</span>
            </span>
          ))}
          note="Applies to every agent of this plugin."
        />
      </div>
    </section>
  );
}

/** One plugin's page: what is wrong, the facts with the command that changes each, what it brings, how to remove it. */
export function PluginDetail({
  plugin: p,
  headRef,
  workflows,
}: {
  plugin: PluginView;
  headRef: Ref<HTMLHeadingElement>;
  /** Names from `GET /api/workflows` whose `plugin` is this one; absent until that list loads. */
  workflows?: string[] | undefined;
}) {
  return (
    <article className="pl-detail" aria-labelledby="pl-title">
      <header className="pl-head">
        <OriginChip plugin={p.id} size="lg" />
        <h2 id="pl-title" ref={headRef} tabIndex={-1}>
          {p.name ?? p.id}
        </h2>
        {p.version && <span className="muted">v{p.version}</span>}
        <PluginStatus plugin={p} />
      </header>
      <p className="mono muted pl-path">{p.path}</p>
      <PluginNotices plugin={p} showOff />
      <Facts plugin={p} />
      <Brings plugin={p} workflows={workflows ?? p.workflows} />
      <p className="pl-remove">
        <span className="pl-cmd-label">To take it off this server:</span>
        <Cmd>{pluginCommand("remove", p.id)}</Cmd>
      </p>
    </article>
  );
}

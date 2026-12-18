import { useState } from "react";
import { formatRoute, type Route } from "../route.ts";
import { plainTitle } from "../thread.ts";
import type { WorkflowListing, WorkflowRow } from "../wire.ts";
import { ownerLabel, runsLine, searchWorkflows } from "../workflows.ts";
import { ListDetail } from "./ListDetail.tsx";
import { OriginChip } from "./OriginChip.tsx";
import { Icon } from "./ui.tsx";
import { WorkflowDetailPane } from "./WorkflowDetailPane.tsx";
import { kindLabel } from "./workflow-kinds/index.ts";

type Props = {
  /** `GET /api/workflows`; null until it has loaded. */
  listing: WorkflowListing | null;
  /** Why the last load failed; the list stays when it has loaded before. */
  error: string;
  onRetry: () => void;
  /** The workflow in the address (`/workflows/:name`). */
  selected: string | null;
  onSelect: (name: string | null) => void;
  /** Goes to another page: a run's task or thread, an agent. */
  onOpen: (r: Route) => void;
  /** A phone: the detail's title is an h2, the top bar has the h1. */
  narrow?: boolean;
};

function Row({
  w,
  selected,
  onSelect,
}: {
  w: WorkflowRow;
  selected: boolean;
  onSelect: (name: string) => void;
}) {
  const [first] = w.errors;
  return (
    <li>
      <a
        href={formatRoute({ view: "workflows", id: w.name })}
        className={`wf-row${selected ? " selected" : ""}`}
        aria-current={selected ? "page" : undefined}
        onClick={(e) => {
          if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return;
          e.preventDefault();
          onSelect(w.name);
        }}
      >
        <span className="wf-row-top">
          <span className="wf-name" title={w.name}>
            {w.name}
          </span>
          <OriginChip plugin={w.plugin} />
          <span className="chip">{ownerLabel(w)}</span>
          {w.kind && w.kind !== "sequence" && (
            <span className="chip kind">{kindLabel(w.kind)}</span>
          )}
          {w.errors.length > 0 && (
            <span className="chip bad">{`${w.errors.length} error${w.errors.length === 1 ? "" : "s"}`}</span>
          )}
        </span>
        {first !== undefined ? (
          <span className="wf-sub bad" title={first}>
            {first}
          </span>
        ) : (
          w.description && (
            <span className="wf-sub desc" title={plainTitle(w.description)}>
              {plainTitle(w.description)}
            </span>
          )
        )}
        <span className={`wf-sub num${w.running > 0 ? " live" : " muted"}`}>
          {w.running > 0 && <span className="dot" aria-hidden="true" />}
          {runsLine(w)}
        </span>
      </a>
    </li>
  );
}

function ListBody({
  listing,
  error,
  onRetry,
  query,
  selected,
  onSelect,
}: Pick<Props, "listing" | "error" | "onRetry" | "selected" | "onSelect"> & {
  query: string;
}) {
  const failed = error !== "" && (
    <div className="wf-error" role="alert">
      <Icon.Alert size={16} aria-hidden="true" />
      <p>{`Could not load workflows: ${error}`}</p>
      <button type="button" className="btn secondary" onClick={onRetry}>
        Try again
      </button>
    </div>
  );
  if (listing === null) {
    return (
      failed || (
        <div className="wf-skeletons" aria-busy="true">
          {[0, 1, 2].map((i) => (
            <div key={i} className="skeleton" />
          ))}
        </div>
      )
    );
  }
  const shown = searchWorkflows(listing.workflows, query);
  return (
    <>
      {failed}
      {listing.workflows.length === 0 ? (
        <p className="empty">
          No workflows yet. Add a folder with WORKFLOW.md under a team, an agent
          or workflows/.
        </p>
      ) : shown.length === 0 ? (
        <p className="empty">{`No workflows match “${query.trim()}”.`}</p>
      ) : (
        <ul>
          {shown.map((w) => (
            <Row
              key={w.name}
              w={w}
              selected={w.name === selected}
              onSelect={onSelect}
            />
          ))}
        </ul>
      )}
    </>
  );
}

/** Workflows: the list on the left, the selected one's steps, runs and attachments on the right. */
export function WorkflowsView({
  listing,
  error,
  onRetry,
  selected,
  onSelect,
  onOpen,
  narrow = false,
}: Props) {
  const [query, setQuery] = useState("");
  const list = (
    <nav className="wf-list" aria-label="Workflows">
      <div className="wf-list-head">
        <input
          type="search"
          className="wf-search"
          aria-label="Search workflows"
          placeholder="Search workflows"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
      </div>
      <div className="wf-scroll">
        <ListBody {...{ listing, error, onRetry, query, selected, onSelect }} />
      </div>
    </nav>
  );
  return (
    <ListDetail
      className="workflows-view"
      list={list}
      picked={selected !== null}
      back={{ view: "workflows", id: null }}
      backLabel="Workflows"
      onBack={() => onSelect(null)}
      detail={
        selected ? (
          <WorkflowDetailPane
            key={selected}
            name={selected}
            onOpen={onOpen}
            narrow={narrow}
          />
        ) : (
          <p className="muted wf-none">
            Select a workflow to see its steps and runs.
          </p>
        )
      }
    />
  );
}

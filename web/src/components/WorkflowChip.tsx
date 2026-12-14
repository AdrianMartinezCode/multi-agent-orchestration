import { useContext } from "react";
import { OpenRouteContext } from "../hooks/openRoute.ts";
import { useStepIds } from "../hooks/useStepIds.ts";
import type { AgentCard } from "../wire.ts";
import { workflowChipText, workflowStepsLine } from "../workflows.ts";
import { RouteLink } from "./RouteLink.tsx";
import { Icon } from "./ui.tsx";

/** A link to a workflow's page, as a chip; the click goes through the page's router. */
function ToWorkflow({
  name,
  label,
  title,
}: {
  name: string;
  label: string;
  title: string;
}) {
  const open = useContext(OpenRouteContext);
  return (
    <RouteLink
      to={{ view: "workflows", id: name }}
      onOpen={open}
      className="wf-chip"
      title={title}
    >
      <Icon.Workflows size={12} aria-hidden="true" />
      <span className="wf-chip-text">{label}</span>
    </RouteLink>
  );
}

/**
 * The workflow a thread or task is in and the step it is at: "dev-change ·
 * build 2/5" (design step 10). `link` makes it a link to the workflow; rows
 * that are buttons themselves pass false, as a link cannot sit inside a button.
 */
export function WorkflowChip({
  workflow,
  step,
  task,
  link = false,
}: {
  workflow: string;
  step?: string | undefined;
  /** The task the chip is for; an adaptive workflow counts its steps by that run's plan. */
  task?: string | undefined;
  link?: boolean;
}) {
  const ids = useStepIds(workflow, step !== undefined, task);
  const text = workflowChipText(workflow, step, ids);
  const title = `Workflow ${workflow}${step ? `, at step ${step}` : ""}`;
  return link ? (
    <ToWorkflow name={workflow} label={text} title={title} />
  ) : (
    <span className="wf-chip" title={title}>
      <Icon.Workflows size={12} aria-hidden="true" />
      <span className="wf-chip-text">{text}</span>
    </span>
  );
}

/** The team header's chips: "Workflow: dev-change", one per attached workflow. */
export function TeamWorkflows({ names }: { names: string[] | undefined }) {
  if (!names?.length) return null;
  return (
    <span className="wf-chips">
      {names.map((n) => (
        <ToWorkflow
          key={n}
          name={n}
          label={`Workflow: ${n}`}
          title={`Open workflow ${n}`}
        />
      ))}
    </span>
  );
}

/** An agent's workflows, with the steps that name it: "dev-change: build, fix". */
export function AgentWorkflows({
  workflows,
}: {
  workflows: AgentCard["workflows"];
}) {
  if (!workflows?.length) return null;
  return (
    <div className="wf-chips">
      {workflows.map((w) => (
        <ToWorkflow
          key={w.name}
          name={w.name}
          label={workflowStepsLine(w)}
          title={`Open workflow ${w.name}`}
        />
      ))}
    </div>
  );
}

import type { Route } from "../../route.ts";
import type { WorkflowDetail } from "../../wire.ts";

/** Draws the "Steps" section of a workflow of one kind (ADR 0122). */
export type KindPanelProps = {
  detail: WorkflowDetail;
  onOpen: (r: Route) => void;
};

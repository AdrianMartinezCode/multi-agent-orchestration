import type {
  ActionError,
  Affected,
  Entity,
  EntitySummary,
  Explanation,
  Matrix,
  RulesVersion,
} from "../../contract/gate.ts";

/** A 400: the body says which kind of input was wrong. */
export class ActionInputError extends Error {
  constructor(readonly body: ActionError) {
    super(body.message);
  }
}

/** The agent named is not one the explainer knows. */
export class UnknownGateAgentError extends Error {}

/** A matrix above its cap. */
export class MatrixTooLargeError extends Error {}

export type ExplainRequest = {
  agent: string;
  /** The action as a `writeq` term. */
  action: string;
  /** The decision facts, as `writeq` text; replaces the none that explain derives. */
  facts?: string[];
  /** Facts of the agents to add or remove, as `writeq` text. */
  agentFacts?: { add?: string[]; remove?: string[] };
  /** Shortcuts for adding or removing the `tainted` and `granted` facts. */
  tainted?: boolean;
  granted?: boolean;
};

export type MatrixRequest = {
  agents?: string[];
  actions: { label: string; term: string }[];
  tainted: boolean;
  granted: boolean;
};

/**
 * Read-only evaluation of the gate and a view of its rules (ADR 0149). Nothing
 * here writes to the audit, the traces or the store; the engine's facts are
 * asserted, queried and cleared in one synchronous block.
 */
export interface GateExplainer {
  /** Throws `ActionInputError` or `UnknownGateAgentError`. */
  explain(req: ExplainRequest): Explanation;
  /** Throws `ActionInputError` or `MatrixTooLargeError`. */
  matrix(req: MatrixRequest): Matrix;
  version(): RulesVersion;
  entities(): EntitySummary[];
  entity(id: string): Entity | null;
  /** Agents a rule (by `rule` name, or `pred` as `name/arity`) applies to; null when no clause is found. */
  affected(query: { rule?: string; pred?: string }): Affected | null;
  /** The ids of the agents the engine knows. */
  agentIds(): string[];
}

export const MATRIX_MAX_AGENTS = 50;
export const MATRIX_MAX_ACTIONS = 40;

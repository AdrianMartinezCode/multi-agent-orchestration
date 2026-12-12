import type { TurnEvent, TurnRequest, Usage } from "../core/domain/types.ts";

/** The only way the loop talks to a model (ADR 0001). */
export interface ModelAdapter {
  id: string;
  /** One model call. `req.model` is informational; the adapter uses its own configured model. */
  complete(req: TurnRequest): AsyncIterable<TurnEvent>;
  cost(usage: Usage): number;
  /** The model's context window in tokens, from `context` in `config/models.json` (ADR 0053). */
  readonly contextWindow?: number;
}

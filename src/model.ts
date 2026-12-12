import type { TurnEvent, TurnRequest, Usage } from "./core/domain/types.ts";
import { ModelCatalog } from "./models/catalog.ts";
import type { ModelsConfig } from "./models/config.ts";

export {
  loadModelsConfig,
  type ModelEntry,
  type ModelsConfig,
  parseModelsConfig,
} from "./models/config.ts";

/** The only way the loop talks to a model (ADR 0001). */
export interface ModelAdapter {
  id: string;
  /** One model call. `req.model` is informational; the adapter uses its own configured model. */
  complete(req: TurnRequest): AsyncIterable<TurnEvent>;
  cost(usage: Usage): number;
  /** The model's context window in tokens, from `context` in `config/models.json` (ADR 0053). */
  readonly contextWindow?: number;
}

/**
 * The adapter for one name: a model, chain, router or inline chain (ADR 0062).
 * Keys and URLs come from the environment. A long-lived caller should keep one
 * `ModelCatalog` instead, so chains share their health.
 */
export function createModel(
  name: string,
  config: ModelsConfig,
  env: NodeJS.ProcessEnv = process.env,
): ModelAdapter {
  return new ModelCatalog(config, env).get(name);
}

import { systemClock } from "./adapters/system/clock.ts";
import { ModelCatalog } from "./core/app/models/catalog.ts";
import type { ModelsConfig } from "./models/config.ts";
import type { ModelAdapter } from "./ports/model.ts";

export {
  loadModelsConfig,
  type ModelEntry,
  type ModelsConfig,
  parseModelsConfig,
} from "./models/config.ts";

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
  return new ModelCatalog(config, systemClock, env).get(name);
}

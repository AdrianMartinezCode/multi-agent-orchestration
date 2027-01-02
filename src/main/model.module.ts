import { existsSync } from "node:fs";
import { join } from "node:path";
import {
  DEFAULT_MODELS_FILE,
  loadModelsConfig,
} from "../adapters/out/definitions/models.ts";
import { CatalogModelGatewayFactory } from "../adapters/out/models/catalog-model-gateway.factory.ts";
import { openaiModelFactory } from "../adapters/out/openai/factory.ts";
import type { ListAgentSpecsPort } from "../core/agent/ports/in/list-agent-specs.port.ts";
import type { ModelsConfig } from "../core/model/domain/model/models-config.ts";
import type { FindModelKindPort } from "../core/model/ports/in/find-model-kind.port.ts";
import type { GetModelCatalogPort } from "../core/model/ports/in/get-model-catalog.port.ts";
import type { GetModelUsagePort } from "../core/model/ports/in/get-model-usage.port.ts";
import type { ModelCatalogReader } from "../core/model/ports/out/model-catalog.reader.ts";
import { FindModelKindUseCase } from "../core/model/queries/find-model-kind/find-model-kind.use-case.ts";
import { GetModelCatalogUseCase } from "../core/model/queries/get-model-catalog/get-model-catalog.use-case.ts";
import { GetModelUsageUseCase } from "../core/model/queries/get-model-usage/get-model-usage.use-case.ts";
import type { Clock } from "../core/shared/clock.ts";

/** The configured catalog over OpenAI-compatible clients, built on first use. */
export function modelCatalog(
  config: ModelsConfig,
  clock: Clock,
  env: NodeJS.ProcessEnv = process.env,
): CatalogModelGatewayFactory {
  return new CatalogModelGatewayFactory(config, clock, env, openaiModelFactory);
}

/**
 * `config/models.json` of the definitions folder that holds the agents; a
 * project with none keeps the repo's own, from the working directory.
 */
export function defaultModelsFile(definitionsDir: string): string {
  const own = join(definitionsDir, "config", "models.json");
  return existsSync(own) ? own : DEFAULT_MODELS_FILE;
}

/** `modelCatalog` of a models file, the repo's own by default. */
export function modelCatalogOf(
  file: string | undefined,
  clock: Clock,
  env?: NodeJS.ProcessEnv,
): CatalogModelGatewayFactory {
  return modelCatalog(loadModelsConfig(file), clock, env);
}

/** The catalog and who uses it, for `pnpm cli models`. */
export function modelUsageModule({
  catalog,
  listSpecs,
}: {
  catalog: ModelCatalogReader;
  listSpecs: ListAgentSpecsPort;
}): { getModelUsage: GetModelUsagePort } {
  const { getModelCatalog, findModelKind } = modelModule({ catalog });
  return {
    getModelUsage: new GetModelUsageUseCase(
      getModelCatalog,
      listSpecs,
      findModelKind,
    ),
  };
}

/** The model queries over a catalog. */
export function modelModule({ catalog }: { catalog: ModelCatalogReader }): {
  getModelCatalog: GetModelCatalogPort;
  findModelKind: FindModelKindPort;
} {
  return {
    getModelCatalog: new GetModelCatalogUseCase(catalog),
    findModelKind: new FindModelKindUseCase(catalog),
  };
}

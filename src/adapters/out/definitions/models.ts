import { readFileSync } from "node:fs";
import { ModelsConfigError } from "../../../core/model/domain/errors/models-config.error.ts";
import {
  type ModelsConfig,
  parseModelsConfig,
} from "../../../core/model/domain/model/models-config.ts";

/** The repo's own models file, from the working directory. */
export const DEFAULT_MODELS_FILE = "agentbus/config/models.json";

/** Reads and checks a models file (ADR 0062). */
export function loadModelsConfig(path = DEFAULT_MODELS_FILE): ModelsConfig {
  let raw: unknown;
  try {
    raw = JSON.parse(readFileSync(path, "utf8"));
  } catch (err) {
    throw new ModelsConfigError(
      path,
      "(root)",
      `cannot be read: ${(err as Error).message}`,
    );
  }
  return parseModelsConfig(raw, path);
}

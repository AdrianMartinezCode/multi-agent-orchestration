import { readFileSync } from "node:fs";
import {
  type ModelsConfig,
  parseModelsConfig,
} from "../../core/domain/models/config.ts";

/** Reads and checks `config/models.json` (ADR 0062). */
export function loadModelsConfig(path = "config/models.json"): ModelsConfig {
  return parseModelsConfig(JSON.parse(readFileSync(path, "utf8")), path);
}

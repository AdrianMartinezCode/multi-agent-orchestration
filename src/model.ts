import { readFileSync } from "node:fs";
import { OpenAICompatibleModel } from "./openai-model.ts";
import type { TurnEvent, TurnRequest, Usage } from "./types.ts";

/** The only way the loop talks to a model (ADR 0001). */
export interface ModelAdapter {
  id: string;
  /** One model call. `req.model` is informational; the adapter uses its own configured model. */
  complete(req: TurnRequest): AsyncIterable<TurnEvent>;
  cost(usage: Usage): number;
  /** The model's context window in tokens, from `context` in `config/models.json` (ADR 0053). */
  readonly contextWindow?: number;
}

export type Provider = "openrouter" | "ollama";
export type ModelEntry = {
  provider: Provider;
  model: string;
  baseURL?: string;
  /** Context window in tokens, for the metrics (ADR 0053). */
  context?: number;
};
/** Alias → provider model, from `config/models.json`. */
export type ModelsConfig = Record<string, ModelEntry>;

const DEFAULT_BASE_URL: Record<Provider, string> = {
  openrouter: "https://openrouter.ai/api/v1",
  ollama: "http://127.0.0.1:11434/v1",
};

export function loadModelsConfig(path = "config/models.json"): ModelsConfig {
  const raw = JSON.parse(readFileSync(path, "utf8")) as unknown;
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    throw new Error(`${path}: must be an object of alias → model entry`);
  }
  for (const [alias, entry] of Object.entries(raw)) {
    const e = entry as Partial<ModelEntry> | null;
    if (!e || (e.provider !== "openrouter" && e.provider !== "ollama")) {
      throw new Error(
        `${path}: "${alias}.provider" must be "openrouter" or "ollama"`,
      );
    }
    if (typeof e.model !== "string" || e.model === "") {
      throw new Error(`${path}: "${alias}.model" must be a non-empty string`);
    }
    if (
      e.context !== undefined &&
      (!Number.isInteger(e.context) || (e.context as number) <= 0)
    ) {
      throw new Error(`${path}: "${alias}.context" must be a positive integer`);
    }
  }
  return raw as ModelsConfig;
}

/** Builds the adapter for an alias. Keys and URLs come from the environment. */
export function createModel(
  alias: string,
  config: ModelsConfig,
  env: NodeJS.ProcessEnv = process.env,
): ModelAdapter {
  const entry = config[alias];
  if (!entry) {
    throw new Error(
      `Unknown model alias "${alias}" (known: ${Object.keys(config).join(", ") || "none"})`,
    );
  }
  if (entry.provider === "openrouter") {
    const apiKey = env.OPENROUTER_API_KEY;
    if (!apiKey)
      throw new Error("OPENROUTER_API_KEY is not set (see .env.example)");
    return new OpenAICompatibleModel({
      id: alias,
      model: entry.model,
      baseURL: entry.baseURL ?? DEFAULT_BASE_URL.openrouter,
      apiKey,
      ...(entry.context !== undefined && { contextWindow: entry.context }),
    });
  }
  return new OpenAICompatibleModel({
    id: alias,
    model: entry.model,
    baseURL: entry.baseURL ?? env.OLLAMA_BASE_URL ?? DEFAULT_BASE_URL.ollama,
    apiKey: "ollama", // Ollama ignores the key, the client requires one
    ...(entry.context !== undefined && { contextWindow: entry.context }),
  });
}

import type { ModelAdapter } from "./model.ts";

/** What a factory needs to build one model client; the catalog resolves it from `config/models.json` and the env. */
export type ModelSpec = {
  /** The name in the catalog (`g`, `default`). */
  id: string;
  /** The provider's name in `config/models.json`. */
  provider: string;
  /** The provider's own model name. */
  model: string;
  baseURL: string;
  apiKey: string;
  /** Client retries on 429 and 5xx; 0 inside a chain (the chain retries). */
  maxRetries: number;
  timeoutMs: number;
  contextWindow?: number;
  price?: { input: number; output: number };
};

/** Builds the client for one model, so the catalog never names a vendor library. */
export interface ModelFactory {
  create(spec: ModelSpec): ModelAdapter;
}

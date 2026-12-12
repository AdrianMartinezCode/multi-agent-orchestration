import type { ModelFactory } from "../../ports/models.ts";
import { OpenAICompatibleModel } from "./openai-model.ts";

/** Every catalog model is an OpenAI-compatible client (ADR 0013). */
export const openaiModelFactory: ModelFactory = {
  create: (spec) => new OpenAICompatibleModel(spec),
};

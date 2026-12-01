# 0013. Model calls: `openai` client, OpenAI tool format normalised into `TurnEvent`

- Status: accepted; default model superseded by [0016](0016-default-model-nemotron.md)
- Date: 2026-12-01

## Context

ADR 0001 allows one library, for model calls only, behind `ModelAdapter`. Iteration 1 targets OpenRouter free models with Ollama as local fallback; both expose the OpenAI chat completions API, including tool calls. The loop must not depend on any provider's response shape, and tests must run offline.

## Decision

- **One client:** the official `openai` npm package, pointed at OpenRouter (`https://openrouter.ai/api/v1`) or Ollama (`OLLAMA_BASE_URL`, default `http://127.0.0.1:11434/v1`) via `baseURL`. `OpenAICompatibleModel` in `src/openai-model.ts` is the only code that imports it.
- **Normalised output:** each completion becomes our `TurnEvent`s in a fixed order: `text` (if any), one `tool_call` per call with parsed `args`, then `done` with usage. Tool-call arguments that are not a JSON object become a `text` event plus a warning, never a crash, so the loop can tell the model what went wrong.
- **Non-streaming** requests for now; `complete()` still returns an `AsyncIterable` so streaming (iteration 2 UI) does not change callers.
- **Retries:** the client's own retry (429, 5xx, with backoff) set to `maxRetries: 1`. After that the error reaches the loop, which releases the message for redelivery (ADR 0010).
- **Aliases:** `config/models.json` maps alias → `{ provider, model, baseURL? }`. Agents name an alias in `model:`. The OpenRouter key comes from `OPENROUTER_API_KEY` in `.env`.
- **`FakeModel`** (`src/fake-model.ts`) plays scripted events per call (a list or a function of the request) and records every request, so loop tests run with no network.
- **Default model (provisional):** `default` → `google/gemma-4-31b-it:free`, chosen from the free OpenRouter models that list `tools` support (10 on 2026-12-01). It has not yet been checked for tool-call reliability; `pnpm smoke:model` does that once a key is configured, and the result is recorded here or in a superseding ADR. `local` → `qwen3:8b` on Ollama, also unverified.

## Consequences

- Swapping or adding an OpenAI-compatible provider is a config entry; a non-compatible one is a new `ModelAdapter`.
- `cost()` returns 0 for now (free tiers and local models).
- Free-tier limits (requests per minute and per day) and privacy settings must be checked on OpenRouter before relying on a model; a 429 after the retry costs one delivery attempt.

# E4. Model adapter

Status: done (real-model smoke check pending: needs an OpenRouter key and/or Ollama)
Depends on: E0
Read first: [architecture.md § Model routing](../../architecture.md#model-routing), ADR [0001](../../decisions/0001-own-agent-loop.md)

## Goal

One `ModelAdapter` interface with two implementations: an OpenAI-compatible client for OpenRouter and Ollama, and a scripted `FakeModel` that makes the loop fully testable offline.

## Scope

- `src/model.ts`:

```ts
interface ModelAdapter {
  id: string;
  complete(req: TurnRequest): AsyncIterable<TurnEvent>;
  cost(usage: { inputTokens: number; outputTokens: number }): number; // 0 for free tiers
}
function createModel(alias: string, config: ModelsConfig): ModelAdapter;
```

- `OpenAICompatibleModel`: uses the `openai` npm client with `baseURL` (OpenRouter or Ollama). Non-streaming is fine for iteration 1; still expose `AsyncIterable` so streaming later doesn't change callers. Maps provider tool calls into `TurnEvent { type: "tool_call" }`, parsing `arguments` JSON; a parse failure becomes a `text` event plus a logged warning, not a crash.
- `config/models.json`: alias → `{ provider: "openrouter" | "ollama", model, baseURL? }`. API key from `OPENROUTER_API_KEY`. Example aliases: `default`, `local`.
- `src/fake-model.ts`: `new FakeModel(script)` where the script is either a list of canned responses or a function `(req) => TurnEvent[]`. Records every `TurnRequest` it receives so tests can assert on context.
- Retry: one retry on 429/5xx with a short backoff; then throw so the loop can leave the message for redelivery.

## Acceptance

- [x] `test/fake-model.test.ts`: scripted tool call and text come out as `TurnEvent`s; requests are recorded.
- [x] `test/model.test.ts`: OpenAI response fixtures (text, one tool call, two tool calls, bad JSON args) map to the right events. No network in tests.
- [ ] Manual smoke script (`pnpm cli model-smoke` or a scratch script, not committed if throwaway) gets a reply from one OpenRouter free model and from Ollama, including one tool call. Note which free models handled tool calls reliably in the ADR.

## ADRs to write

- `openai` npm client as the only provider library; OpenAI tool-calling format normalised into `TurnEvent` (README decision 4).
- Which free model(s) are the default, with the tool-call check result. Check current OpenRouter limits and privacy settings first.

Both → [ADR 0013](../../decisions/0013-openai-client-tool-format.md) (default model provisional until the smoke check; replaced after it by [ADR 0016](../../decisions/0016-default-model-nemotron.md)).

## As built

- `src/model.ts` (interface, config, `createModel`), `src/openai-model.ts` (adapter and mapping), `src/fake-model.ts`.
- Retry is the `openai` client's own (`maxRetries: 1`), not custom code.
- `pnpm smoke:model [alias]` (`scripts/model-smoke.ts`) is the manual check: it asks for one `send_message` call and exits non-zero if none comes back.
- Not yet run: no `.env` and no local Ollama when E4 was built.

## Out of scope

Fallback chains, multiple providers per agent, cost tracking beyond the `cost()` stub, streaming to a UI.

# 0062. N providers, fallback chains and task routers for native agents

- Status: accepted
- Date: 2026-12-03

## Context

Native agents name one alias in `model:`, and `config/models.json` maps it to one model on OpenRouter or Ollama (ADR 0013). If that model is rate-limited or down, the turn fails and the message goes back to the queue, using one of its three delivery attempts. OpenRouter's free models are capped at 50 or 1000 requests a day, and other providers (Groq, Cerebras, Gemini, NVIDIA NIM, Cloudflare) offer OpenAI-compatible free tiers we cannot use today. The human asked for N providers, fallback models for some agents, and a configurable router that picks a model per task for others, while some agents stay fixed on one model.

We studied two gateways that do this, [freellmapi](../research/free-llm-routing/freellmapi.md) and [OmniRoute](../research/free-llm-routing/omniroute.md). They agree on a pipeline: name → candidate list → capability and health filters → ordering strategy → walk the list, classifying each error as "next candidate" or "stop", with cooldowns that honour `Retry-After` and a trace of every attempt. We take the patterns, not the code, and leave out their account pooling, subscription reuse, bandit scoring and signed catalogs.

## Decision

**One name space, four kinds of names** in `config/models.json`, with this shape:

```json
{
  "providers": { "groq": { "baseURL": "https://api.groq.com/openai/v1", "apiKeyEnv": "GROQ_API_KEY" } },
  "models":    { "llama": { "provider": "groq", "model": "llama-3.3-70b-versatile", "context": 131072,
                            "limits": { "rpm": 30, "rpd": 1000 }, "price": { "input": 0, "output": 0 } } },
  "chains":    { "free": { "models": ["llama", "default", "local"], "strategy": "priority" } },
  "routers":   { "by-task": { "rules": [ { "when": { "match": "code|bug" }, "use": "coder-chain" } ], "default": "free" } }
}
```

- **Providers** are OpenAI-compatible endpoints: `baseURL` (or `baseURLEnv`), `apiKeyEnv` (the variable's name, never the key; unset means keyless), optional `timeoutMs` (default 120 s). `openrouter` and `ollama` are built in, so a config without `providers` keeps working.
- **Models** (the old aliases) are one model on one provider, with optional `context`, `tools` (false means it cannot call tools, so it is skipped while the agent has tools), `limits` (`rpm`, `rpd`, checked before a call) and `price` (USD per million tokens, for the turn's cost).
- **Chains** are ordered fallback lists of models. Strategies: `priority` (list order, the default) and `round-robin` (rotate the start on each call, to spread load across free tiers).
- **Routers** are ordered rules; the first whose `when` holds picks a model, chain or inline chain, else `default`. Conditions (all given ones must hold): `agent` (ids), `tags` (any of the agent's `tags:`), `from` (sender ids or `human`), `match` (case-insensitive regex on the triggering message), `minTokens` / `maxTokens` (estimated prompt size, characters / 4). Rules, not a classifier: they are cheap, explainable and testable.
- The old flat format (alias → `{ provider, model }`) still loads, as `models` only.
- Names are unique across models, chains and routers. A chain holds models only; a router's targets are models or chains, not routers. Everything is checked at load with the name and field in the error.

**Agents choose by name.** `model:` takes a model (fixed: one model, no fallback, as today), a chain, a router, or an inline chain written as a list (`model: [llama, default]`) or `a > b`. A new `tags:` list feeds router rules. Claude Code agents keep passing `model:` to `claude --model`; lists are rejected there.

**Everything is a `ModelAdapter`.** The catalog builds `OpenAICompatibleModel` for models, `ChainModel` for chains and `RouterModel` for routers, so the turn loop still asks `deps.models(name)` for one adapter. The router evaluates its rules on each model call from a route context added to `TurnRequest` (agent, tags, sender, message body) and reports a `route` event; the loop stores a `route` step when the target changes.

**Fallback happens per model call, inside the turn.** `ChainModel` walks its candidates:

1. Skip a candidate that is cooling down, over its `rpm`/`rpd`, lacks tools the request needs, or whose `context` is smaller than the estimated prompt. If every candidate is skipped, try the skipped ones anyway, soonest-available first (fail open), so a full chain degrades to a normal error instead of a silent stop.
2. Call it with no client retries (the chain is the retry). Errors are classified:

   | Error | Class | Cooldown | Then |
   |---|---|---|---|
   | 429 | `rate_limited` | `Retry-After` (header seconds or date, capped at 24 h), else backoff | next |
   | 402 | `out_of_credits` | 1 h | next |
   | 401, 403 | `auth` | 1 h | next |
   | 404 | `model_not_found` | 1 h | next |
   | 413, or 400 that mentions context/tokens/too long | `context_too_large` | none | next |
   | 408, 5xx, timeout, network error | `upstream` | backoff | next |
   | other 400, 422 | `bad_request` | none | stop: the request itself is wrong |
   | abort (thread cancelled) | | none | stop |

   Backoff is 30 s × 2^(failures − 1), capped at 10 min; a success resets it.
3. Every candidate tried or skipped becomes an attempt `{ model, provider, outcome, status?, ms, error? }`. The `done` event carries the served model and the attempts; the loop stores them on the `model_call` step, and the served model on the turn's metrics.

If every candidate fails, the chain throws one error naming each attempt, and the message is released as before (ADR 0010). A fixed model behaves exactly as before (one client retry), plus the served model and cost on its metrics.

**Health is in memory**, shared by all chains in the process and keyed by model name: cooldown until, consecutive failures, last reason, and request times for `rpm`/`rpd`. A restart forgets it; at our volume that costs a few failed calls. `GET /api/models` returns the catalog (no keys, only whether each key is set) and the live health; `pnpm cli models` prints the catalog.

**Cost:** OpenRouter's `usage.cost` when present, else `price` × tokens, added to `TurnMetrics.costUsd`.

## Consequences

- Adding a provider is a config entry and an environment variable. Free tiers from several providers can back one agent, and a paid model can sit last in a chain as the safety net.
- Some agents stay fixed: a model name means no fallback and no routing.
- Within one turn, rounds can be answered by different models, and quality can drop when the best free models run out. The page shows which model answered each round and why others were skipped.
- Health and `rpd` counters reset on restart. Persisting them, probing cooled-down models, scoring by latency or reliability, and model capabilities beyond tools stay deferred until a real need appears.
- `config/models.json` is still read once when the server starts; editing it needs a restart (`serve --models <file>` points at another file).

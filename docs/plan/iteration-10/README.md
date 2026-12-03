# Iteration 10 plan: N providers, fallback chains and task routers

Status: built (2026-12-03), waiting for the human's review. Design in [ADR 0062](../../decisions/0062-providers-chains-routers.md); research in [docs/research/free-llm-routing](../../research/free-llm-routing/README.md).

Test: **a native agent on a chain gets its answer from the second model when the first returns 429, the turn stores both attempts, the first model cools down and is skipped on the next turn; a router agent sends a message matching a rule to that rule's target; a fixed agent behaves as before.**

## Requirements (from the human)

1. "We want to be able to use N providers."
2. "For certain agents, be able to choose fallback models as they do."
3. "Customise an LLM router: depending on the task, choose one or another for certain agents."
4. "Some agents are already predefined what model to pick because certain purposes need fixed agents; for others, we want this fallback or router mechanism."
5. "Standardise this with the provided repositories": patterns from freellmapi and OmniRoute, not their code.

## What we found

- Every native model call goes through `deps.models(alias)` → one `ModelAdapter` (`src/turn.ts`), created once per alias in `src/cli/stack.ts`. A router or a chain can be one more adapter, so the turn loop barely changes.
- `release` keeps a message's attempts and each claim adds one (max 3). Fallback inside the turn saves those attempts; nothing is committed until the turn ends, so retrying a model call mid-turn is safe.
- Nothing records which model answered a turn, and native cost is never set (`cost()` is unused).
- Both gateways share one pipeline (see the ADR). Their extra parts (account pooling, subscription reuse, bandit scoring, signed catalogs, persistence of health) stay out.

## Epics

| # | Epic | Owns | Depends on |
| --- | --- | --- | --- |
| E0 | Catalog | `config/models.json` v2 (providers, models, chains, routers), validation, old format still loads, `src/models/config.ts` | none |
| E1 | Chains and health | error classes and `Retry-After`, cooldowns and `rpm`/`rpd`, `ChainModel` with skip, fail-open and attempts, cost per model | E0 |
| E2 | Routers and agents | `RouterModel` with rules, route context on `TurnRequest`, `model:` lists and `tags:` in frontmatter, `route` and attempts on turn steps, served model on metrics | E1 |
| E3 | Surfaces | `GET /api/models`, `pnpm cli models`, `serve --models`, the page shows each round's model, attempts, route and the agent's routing with health | E2 |
| E4 | Verify | unit tests, integration test through the stack with a fake OpenAI-compatible server, `pnpm sandbox:routing`, browser e2e, this checklist | all |

```
E0 ── E1 ── E2 ── E3 ── E4
```

## Iteration checklist

1. [x] `pnpm check` passes.
2. [x] Unit: config validation (names unique, unknown refs, old format), error classification table, `Retry-After` forms, cooldown backoff, `rpm`/`rpd` windows, chain skip / fail-open / stop on `bad_request`, round-robin, router rule matching.
3. [x] Integration (`test/routing-stack.test.ts`): the real stack and catalog against a fake OpenAI-compatible HTTP server; a chain agent falls back on 429 and the stored turn has the attempts and the served model; the next turn skips the cooling model; a router agent picks by rule; a fixed agent's failure releases the message.
4. [x] E2E (`pnpm test:e2e`): `pnpm sandbox:routing`'s setup in a headless browser; a message to the chain agent shows the reply, the model that answered, and the skipped/failed attempt; the agent panel shows the chain with the cooling model.
5. [ ] The human points a chain at two real free providers (for example Groq and OpenRouter) and sees a fallback on the page.

## As built

- `src/models/`: `config.ts` (load and check), `errors.ts` (the table), `health.ts` (cooldowns, `rpm`/`rpd`), `chain.ts`, `router.ts`, `catalog.ts` (names → adapters, the view for the API). `src/model.ts` keeps `ModelAdapter` and `createModel`.
- The leaf adapter reports the served model and its cost (`usage.cost` or `price`); turns store `model` and `attempts` on `model_call` steps, a `route` step when a router's choice changes, and `model` plus `costUsd` in the metrics. Log rows carry the turn's metrics, so a chat bubble says which model answered ("helper by backup").
- The page: "by <model>" on agent bubbles, the attempts under each model reply, the route step, and a "Model" section in the agent panel (fixed model, chain members with health, or a router's rules), with failure reasons in plain words.
- `config/models.json` now lists Groq, Cerebras and Gemini as providers (keys optional), chains `free` and `free-spread`, and router `by-task`. Every agent in `agents/` still uses `default`, so nothing changes until an agent opts in.
- Tests: 41 new unit and integration tests (469 in all), and 5 browser tests in `pnpm test:e2e`. The browser MCP server did not start in this session (`pnpm` was not on the `PATH` of the app), so the browser check used Playwright directly; screenshots are in `data/browser/e2e-routing-*.png`.
- A design critique of the new parts led to numbering the chain's models (order matters) and plain words for failure reasons.

## Cross-cutting decisions made in this plan

- One ADR (0062) covers config, chains, routers and the surfaces, since they ship together.
- Health lives in memory; persisting it is deferred.
- The e2e test drives Playwright directly (`test/e2e/`), not the `browser` MCP server, so it runs in CI and without an MCP client. ADR 0056's manual check still applies.

## Out of scope

- Account or key pooling, subscription reuse, scraping (see the research).
- Scoring by latency or reliability, probing cooled-down models, LLM-based routing.
- Routing Claude Code agents between Claude models.
- Anthropic or Gemini native formats: every provider here is OpenAI-compatible.

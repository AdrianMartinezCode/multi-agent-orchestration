# Free LLM routing: what freellmapi and OmniRoute do, and what it would take for us

Investigation, 2026-12-03. Read-only study of two gateways that promise "free" LLM access across many providers:

- [tashfeenahmed/freellmapi](https://github.com/tashfeenahmed/freellmapi) at `7e99a20`. Details: [freellmapi.md](freellmapi.md)
- [cheaper-inference/omniroute](https://github.com/cheaper-inference/omniroute) at `f1e68552`. Details: [omniroute.md](omniroute.md), provider census: [omniroute-providers.txt](omniroute-providers.txt) (`id|auth|kind|base URL`)

Neither repo was installed or run. Each detail file cites `path:line` in its repo. Free-tier limits are what the repos' catalogs assume and change often, so check them with the provider before relying on them.

## Short answers

**Do they need external provider API keys?** Yes. Neither one has free inference of its own. Both are self-hosted gateways that stack the user's own credentials:

| | freellmapi | OmniRoute |
|---|---|---|
| Your own API keys | Almost every provider (~106 registered) | 193 of 305 providers |
| Keyless endpoints | A few (Kilo 200 req/h per IP, OVH 2 req/min per IP, AI Horde) | ~9 keyless, ~9 with an optional key |
| Reuse of subscription CLIs over OAuth | None | 24 OAuth providers: Claude Pro/Max, Codex/ChatGPT, Copilot, Cursor, Kiro, Antigravity, ... |
| Cookie-scraped web chat UIs | None (Puter's internal API is mildly grey) | ~25 (claude.ai, chatgpt.com, gemini, grok, deepseek, duck.ai, ...) |
| Account pooling | Several keys per platform, plus a proxy per key for a different exit IP | Many accounts per provider, one account's quota shared by many downstream keys |

**How do they route?** The same shape in both:

1. An **OpenAI-compatible entry point** (`/v1/chat/completions`), plus Anthropic `/v1/messages` and Gemini `/v1beta` so Claude Code and other CLIs can point at it. Internally everything is translated to OpenAI format.
2. **The model name is a routing request**, not a model: `auto`, `auto:fast`, a named chain ("combo") or a pinned `provider/model`.
3. **A candidate list** of (provider, model, key) entries, ordered by a strategy: priority, round-robin, or a score of reliability, speed, intelligence and remaining quota.
4. **Each candidate is checked before use**: is it in cooldown, and are its RPM/RPD/TPM/TPD counters (kept in SQLite) under the limits.
5. **A fallback loop**: call; on 429, 5xx or timeout, cool down that key/model and try the next one. freellmapi makes up to 20 tries within 45 s. OmniRoute moves to the next target on anything except a malformed 400.
6. **Cooldowns follow `Retry-After`**, then escalate. freellmapi: 2 min, 10 min, 1 h, 24 h, and a spent daily quota waits for the provider's reset time. OmniRoute: 1 s·2^n up to 2 min, per-model lockouts of 1 to 20 min, and a circuit breaker per provider.
7. **With streaming**, the gateway can still switch provider until the first content byte has gone to the client.
8. **Fixes for weak models**: freellmapi has about 380 lines that rescue tool calls a free model wrote as plain text.

## Where the "free" actually comes from

1. **Official free tiers, one account per provider.** This is legitimate, but the tiers are small:

   | Provider | Free-tier limit the repos assume |
   |---|---|
   | Google AI Studio (Gemini Flash) | ~10 RPM / 20 RPD per key |
   | Groq | 30 RPM, ~1000 RPD, 6–8k TPM (too small for big tool schemas) |
   | Cerebras | 30 RPM, 1M tokens/day (OmniRoute's catalog says a one-time $5 credit) |
   | Mistral | 2 RPM (OmniRoute says the free tier is retired) |
   | NVIDIA NIM | ~40 RPM per account |
   | Cloudflare Workers AI | a daily allowance of neurons |
   | OpenRouter `:free` | 20 RPM; 50 requests/day per account, 1000/day once the account has bought $10 of credits |

   Together that is a few thousand requests a day, spread across models of very different quality.
2. **Multiplying the free tiers** with several accounts per provider, a different exit IP per key, or the per-IP anonymous endpoints. This usually breaks the provider's terms.
3. **Reusing flat-rate subscriptions** (OmniRoute only): it pretends to be Claude Code, Codex, Copilot or Cursor using their public OAuth client IDs. It also copies Claude Code's billing fingerprint, makes the TLS handshake look like Chrome's, adds zero-width characters to hide client names in prompts, and can install a root CA and edit `/etc/hosts` to intercept official CLIs. The repo itself records Google accounts suspended for routing through Antigravity. **We should not do any of this.**

## Fit with our project

Today (`src/model.ts`, `src/openai-model.ts`, `config/models.json`):

- An alias maps to exactly one `{ provider: "openrouter" | "ollama", model }`. There is no fallback.
- `default` is `nvidia/nemotron-3-ultra-550b-a55b:free`, so the default agent pays nothing per token but is held to OpenRouter's free cap (50 or 1000 requests a day). Any cost comes from non-`:free` models or from Claude agents.
- `maxRetries: 1`, after which the message goes back to the queue (ADR 0010/0013).
- `cost()` returns 0, so we do not see what we spend (ADR 0053 tracks tokens).

Because everything goes through one `OpenAICompatibleModel`, most of the gateway idea is a config change plus one new adapter.

## How hard is it to emulate? Options, cheapest first

| # | Option | Effort | Savings | Risk |
|---|---|---|---|---|
| 0 | **Measure first:** compute `cost()` from OpenRouter's `usage.cost` (or its generation stats) and record it per turn | ~30 LOC | Shows where the money goes | None |
| 1 | **OpenRouter-native fallback:** send `models: [a:free, b:free, paid]` and `provider: { sort: "price" }` in the request body | ~20 LOC + config | Free models first, paid only when they fail | Low; still one vendor |
| 2 | **Our own provider chain:** each alias is an ordered list of `{ provider, model }` across OpenAI-compatible free tiers (Groq, Cerebras, Gemini's OpenAI-compatible endpoint, NVIDIA NIM, Cloudflare, OpenRouter `:free`, Ollama), with paid OpenRouter last | **~450–750 LOC**: provider table + env keys (~80), usage table with RPM/RPD/TPM checks (100–150), cooldowns that honour `Retry-After` (80–120), fallback loop in the adapter (80–150), error classification (60–100), chars/4 token estimate, tests | Most of the legitimate savings: thousands of free requests a day | Quality changes between turns, tool-call reliability differs per model, one key per provider to manage |
| 3 | Option 2 plus tool-call rescue and a simple quality score | +150–300 LOC | Fewer failed turns on weak models | More heuristics to maintain |
| 4 | **Run freellmapi locally** and point an alias at `http://localhost:3001/v1` with `model: "auto"` | Config only | Same as 2/3 | Untrusted third-party code holds all our keys; the model list comes late from a paid remote catalog; least predictable |
| 5 | OmniRoute's subscription reuse, fingerprinting, MITM, scrapers | Heavy, and constant upkeep as providers change | Large | **Breaks terms, risks bans, needs a system-wide CA. Do not.** |

Not worth copying: the 80- to 300-provider catalogs, signed catalog sync, inbound Anthropic/Gemini translation (we only call out), the bandit scoring, key pooling and per-IP proxies. Gemini has an OpenAI-compatible endpoint, so we would not need a Gemini adapter.

## Recommendation

1. Do **option 0** now, so decisions rest on numbers.
2. Do **option 1** next: cheap, no new infrastructure.
3. If OpenRouter's free cap is still the limit, build **option 2** behind `ModelAdapter`, as an ADR plus one epic. Assign it per agent: free chains for low-stakes or high-volume agents, paid models for agents where tool-call quality matters. Our headless `claude` agents remain the sanctioned way to use a Claude subscription.

Caveats for agents on free chains: the best models hit their daily caps early, so later turns land on weaker models. Small TPM limits can reject long contexts or big tool schemas. Several relays and free tiers train on prompts, so keep private data off them.

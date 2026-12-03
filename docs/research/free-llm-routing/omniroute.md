# OmniRoute (github.com/cheaper-inference/omniroute): investigation notes

Snapshot: version 3.8.55 (`package.json`, `llm.txt:11`). I only read the code. Nothing was installed or run.
All paths are relative to the repo root. Line numbers refer to this snapshot.

TL;DR: OmniRoute does not give you free inference of its own. It is a self-hosted gateway, about
1.2M lines of TS/JS, that gives one OpenAI-compatible endpoint (`http://localhost:20128/v1`) in front
of roughly 300 provider definitions. "Free/cheap" comes from four sources:
(a) the documented free tiers of real API providers (Gemini AI Studio, Groq, OpenRouter `:free`,
Cloudflare Workers AI, NVIDIA NIM, Cohere trial, and so on), keyed by the user's own accounts;
(b) reusing the user's flat-rate subscriptions (Claude Pro/Max, ChatGPT/Codex, Copilot, Cursor,
Kiro, Antigravity) by replaying the official CLI's OAuth tokens and impersonating its traffic;
(c) scraping consumer web chat UIs with pasted cookies (claude.ai, chatgpt.com, gemini, grok,
deepseek, duck.ai, ...); and (d) routing that rotates across many accounts and providers, with
fallback and cooldown on 429 and quota errors. (a) and (d) are legitimate and cheap to copy. (b) and
(c) are grey under the providers' terms or plainly against them, and the repo's own docs record bans.

---

## 1. What it is overall

- **Stack** (`llm.txt:13-27`): Node 22/24 ESM, **Next.js 16 App Router** + React 19 (dashboard and API
  routes in one process), TypeScript, **SQLite via better-sqlite3**, Zod v4, Tailwind, next-intl
  (67 languages). It is published as the npm package `omniroute` (`package.json` `bin.omniroute` →
  `bin/omniroute.mjs`), as Docker images, and as an Electron app.
- **How it runs**: `npm start` → `node scripts/dev/run-next.mjs start` (`package.json` scripts).
  The default port is 20128 (`.env.example:189-190`, `electron/main.js:98`). The CLI
  `bin/omniroute.mjs` wraps it (Commander, about 70 commands, `--mcp` for stdio MCP; lines 1-15).
- **Layout**:
  - `src/app/api/v1/**`: the public inference API (OpenAI, Anthropic, Responses, Gemini, Ollama
    shapes). `src/app/api/**`: management API (providers, oauth, combos, ...). `src/app/(dashboard)`: UI.
  - `src/sse/`: the request pipeline glue (`src/sse/handlers/chat.ts`, 10k lines across the
    handlers; `src/sse/services/auth.ts`, 3981 lines, for credential selection and cooldowns).
  - `open-sse/`: npm workspace `@omniroute/open-sse` ("streaming engine — handles provider
    dispatch, protocol translation, and SSE streaming", `open-sse/package.json`). It is **not** a
    separate server; Next routes import it. Subdirs: `config/` (provider registry, about 289 provider
    folders under `open-sse/config/providers/registry/`), `executors/` (about 150 per-provider
    executors), `translator/` (format conversion), `services/` (343 files: combo engine,
    accountFallback, autoCombo, quota, ...), `handlers/` (chatCore etc.).
  - `src/lib/db/`: SQLite modules plus 263 SQL migrations (`src/lib/db/migrations/`).
  - `src/lib/oauth/`: OAuth/device-code flows for subscription CLIs.
  - `src/mitm/`: TLS-intercepting proxy (see §2.4).
  - `electron/`: desktop shell. `electron/main.js:33,139` spawns the Next standalone server with
    Electron's Node.
  - `packages/browser-pool`: headless browser pool used by some web-scraping executors.
- **Size** (non-test JS/TS, counted with `wc`): `open-sse` ≈ 525k lines (executors 109k, services 191k,
  handlers 69k, translator 28k). `src/app` ≈ 340k. `src/lib` ≈ 275k. `src/mitm` ≈ 11k. This is a very
  large, fast-moving codebase: issue numbers in the comments go above #20000.
- **Extras unrelated to routing**: MCP server, A2A protocol, "memory", "skills", guardrails, evals,
  cloud agents, Cloudflare tunnels, prompt compression (`llm.txt:278-308`).

## 2. Credentials: your own keys? Providers, auth methods, free tiers, grey areas

**Yes, the user brings every credential.** The README says so directly (`README.md:28`): "Bring your own
provider accounts. These are third-party free tiers, not a token grant from OmniRoute." Each provider
is stored as a *connection* row (`llm.txt:380`) with `authType` = oauth / apikey / free (none), and a
provider can have many connections, which is how multi-account rotation works.

### 2.1 Provider registry shape

Each provider is a `RegistryEntry` (`open-sse/config/providers/shared.ts:147-230`): `id`, `alias`
(the model prefix, e.g. `cc/claude-opus-4-6`), `format` (openai | claude | gemini | openai-responses |
kiro | cursor | antigravity | ...), `executor`, `baseUrl`, `authType`, `authHeader`, `headers`,
`oauth{clientIdEnv, clientIdDefault, tokenUrl}` and a static `models[]` list. The registry is
assembled in `open-sse/config/providers/index.ts` and flattened by
`open-sse/config/providerRegistry.ts:34-97` (`generateLegacyProviders`).

I grepped the 305 `index.ts` entries (the full list is extracted to `scratchpad/providers.txt`). Counts by `authType`:
193 `apikey` (about 25 of these are cookie-based web scrapers), 24 `oauth`, 9 `none` (keyless), 9
`optional`. About 70 entries declare no authType: they are mostly OpenAI-compatible resellers and
default to an API key.

### 2.2 Provider list by auth method

**OAuth / subscription-CLI token reuse (24)**, from `providers.txt` and `src/lib/oauth/constants/oauth.ts`:

| id (alias) | Upstream | How auth is obtained |
|---|---|---|
| `claude` (cc) | `https://api.anthropic.com/v1/messages?beta=true` (`registry/claude/index.ts:13-28`) | Claude.ai OAuth PKCE (`oauth.ts:46-60`: authorize `claude.ai/oauth/authorize`, token `api.anthropic.com/v1/oauth/token`, embedded Claude Code client_id) **or** paste a `claude setup-token` `sk-ant-oat01-…` 1-year token (`docs/providers/CLAUDE_CODE_SETUP_TOKEN.md:7-35`; `src/lib/oauth/providers/claude.ts:6`). Pro/Max subscription. |
| `codex` | `https://chatgpt.com/backend-api/codex/responses` | OpenAI auth PKCE with the Codex CLI client_id (`oauth.ts:63-67`); can also import or write `~/.codex/auth.json` (`src/lib/oauth/utils/codexAuthFile.ts:32-40`). ChatGPT Plus/Pro subscription. |
| `chatgpt` | `https://api.openai.com/v1/responses` | same OpenAI OAuth client (`oauth.ts` OPENAI_CONFIG ≈ l.356) |
| `github` / `ghe-copilot` | `https://api.githubcopilot.com/chat/completions` | GitHub device flow with the Copilot client_id, then exchange at `api.github.com/copilot_internal/v2/token` (`open-sse/executors/github.ts:556`, `oauth.ts` GITHUB_CONFIG ≈ l.370-378). Sends `Editor-Version: copilot/x` headers (`open-sse/config/providerHeaderProfiles.ts:475,545`). |
| `antigravity`, `agy` | `https://daily-cloudcode-pa.googleapis.com`, `cloudcode-pa.googleapis.com` (`open-sse/config/antigravityUpstream.ts:2-12`) | Google OAuth with the Antigravity IDE's public client_id/secret (`oauth.ts:293-339`). The free catalog marks it "keyless", `tos: "avoid"`. |
| `cursor` | `https://api2.cursor.sh` (protobuf + checksum, `executors/cursor.ts`, 1886 lines) | Cursor deep-login poll (`oauth.ts` CURSOR_CONFIG ≈ l.473-481), **or reads Cursor's local `state.vscdb` SQLite token** (`src/lib/cursor/tokenExtractor.ts:199-221`). |
| `kiro` | `https://codewhisperer.us-east-1.amazonaws.com/generateAssistantResponse` | AWS SSO OIDC device flow / Kiro social login (`oauth.ts` KIRO_CONFIG ≈ l.436-465). Free plan has 50 credits/month (`freeModelCatalog.data.ts:342-350`), `tos: avoid`. |
| `grok-cli` | `https://cli-chat-proxy.grok.com/v1/chat/completions` | x.ai device flow, `grok-cli:access` scope (`oauth.ts:160-191`) |
| `cline`, `clinepass`, `kilocode`, `megabrain`, `openference`, `workbuddy`, `codebuddy-cn/intl`, `trae`, `qoder`, `zed-hosted`, `devin-cli`, `devin-desktop`, `gitlab-duo`, `k3.1-pro`, `kimi-coding`, `muse-code`, `minimax-code` | various coding-assistant backends | each IDE or CLI's own OAuth/device flow, with embedded public client IDs |

Not found: no Qwen-Code OAuth and no separate Gemini-CLI OAuth provider. Google subscription access goes
through Antigravity/agy (the same Cloud Code backend). Qwen is API-key only (`qwen-cloud`, `qwen-cloud-token-plan`).

**Keyless (`none`, 9)**: `duckduckgo-web` (`https://duck.ai/duckchat/v1/chat`; solves DDG's
browser challenge, `open-sse/executors/duckduckgo-web/challenge.ts`), `cloudflare-playground`,
`veoaifree-web`, `uc`, plus local-CLI bridges `auggie`, `codex-app-server`, `devin-cli-agentic`,
`zcode`, `MiniMax-M3.1-Flash` (stdio/websocket to locally installed CLIs).

**Optional key (9)**: `g4f-*` (gpt4free relays at `g4f.space`), `pollinations`
(`gen.pollinations.ai`), `kilo-gateway`, `naga-ac`, `ovhcloud`.

**Cookie-scraped consumer web UIs** (`authType: "apikey"` with `authHeader: "cookie"`, e.g.
`registry/claude/web/index.ts:3-10`): `claude-web` (claude.ai/api/organizations), `chatgpt-web`,
`chatgpt-web-codex`, `gemini-web` (gemini.google.com), `grok-web`, `deepseek-web` (includes a
**proof-of-work solver**, `open-sse/lib/deepseek-pow.ts`), `kimi-web`, `perplexity-web`,
`copilot-web` / `copilot-m365-web` (websocket), `muse-spark-web` (meta.ai graphql), `notion-web`,
`t3-web`, `zai-web`, `doubao-web`, `yuanbao-web`, `tencent-aistudio-web`, `blackbox-web`,
`huggingchat`, `poe`, `v0-vercel`, `venice`, `lmarena`, `adapta-web`, `conol-web`, `notrack-web`,
`tinycms-web`. These models usually have `toolCalling: false` (`registry/claude/web/index.ts:15`).

**Standard API-key providers (main ones, all "default" OpenAI-compatible executor unless noted)**:
openai `api.openai.com/v1/chat/completions`; anthropic `api.anthropic.com/v1/messages`;
gemini `generativelanguage.googleapis.com/v1beta/models`; vertex (service-account JSON);
groq `api.groq.com/openai/v1`; cerebras `api.cerebras.ai/v1`; mistral `api.mistral.ai/v1`;
openrouter `openrouter.ai/api/v1`; deepseek `api.deepseek.com`; xai `api.x.ai/v1`;
together; fireworks; nvidia `integrate.api.nvidia.com/v1`; cloudflare-ai (`api.cloudflare.com/client/v4/accounts`);
sambanova; huggingface `router.huggingface.co/v1`; cohere (compat endpoint); deepinfra; hyperbolic;
chutes; perplexity; kimi/moonshot; glm/z.ai coding plan; alibaba dashscope; ollama-cloud;
opencode-zen/go; bedrock; azure. There is also a long tail of roughly 150 small OpenAI-compatible
resellers and aggregators (e.g. `api-airforce`, `agentrouter`, `bazaarlink`, `xkiro`, `llm7`,
`freetheai`, `zenmux-free`, `free-ai`, ...). Custom `openai-compatible-*` and `anthropic-compatible-*`
connections take any base URL (`llm.txt:367`).

### 2.3 Free tiers and limits (from the curated catalog)

`open-sse/config/freeModelCatalog.data.ts` (840 lines, 573 rows) is a hand-curated catalog
(header l.1-17). Every numeric row needs an `// evidence:` source. Each row has `freeType`
(`recurring-daily|monthly|uncapped`, `one-time-initial`, `keyless`, `discontinued`) and a
`tos: ok|caution|ambiguous|avoid` rating. Rows marked `avoid` are excluded from `auto` routing by default
(`README.md:216`). Examples, with the catalog's own evidence:

| Provider | Free offer (per catalog) | Lines |
|---|---|---|
| Groq | 30 RPM / 1K RPD / 8K TPM / **200K TPD per model** (gpt-oss-120b, gpt-oss-20b, qwen3.8-27b), about 6M tokens/month per model; hard 429, no card | 264-276 |
| OpenRouter `:free` | **50 req/day** shared across all `:free` models (1000/day after a $10 deposit, in `FREE_TIER_BOOSTS`) | 446-457 |
| Gemini AI Studio | free tier exists but Google no longer publishes figures, so `recurring-uncapped`, per project (2.5-flash, flash-lite, 3-flash-preview) | 252-258 |
| Cloudflare Workers AI | daily neuron allowance (about 22.7M tokens/month for glm-4.7-flash; llama-3.3-70b about 150 responses/day) | 172-183 |
| NVIDIA NIM | free developer endpoints, rate-limited, no token cap published | 408-419 |
| Cohere trial | 1,000 calls/month | 184-191 |
| Cerebras | one-time $5 credit, card required | 165-168 |
| api.airforce | 1 RPM, 1000 RPD (anonymous reseller, `tos: caution`) | ≈ 52-58 |
| Mistral | free tier retired 2026-11-23 (`discontinued`) | 366-373 |
| Kiro | 50 credits/month, `tos: avoid` | 342-350 |
| Antigravity/agy, duck.ai | `keyless`, `tos: avoid` | 37-45, 227-232 |

The catalog explains why the "free" headline is modest: OpenRouter free is only 50 requests a day, and
Groq free is about 200K tokens a day per model. The large "free" capacity comes from subscription reuse
and from many accounts.

### 2.4 OAuth/token reuse flows and ToS-grey mechanisms

1. **Embedded public client IDs of official CLIs.** `open-sse/utils/publicCreds.ts` stores the Claude
   Code, Codex, Antigravity, Copilot, Grok, Kimi, ... client IDs and secrets **XOR-masked so GitHub
   secret scanning will not flag them** (`docs/security/PUBLIC_CREDS.md:21-29`). OmniRoute then runs
   the vendor's own OAuth flow as if it were that CLI, and stores and refreshes the tokens itself
   (`tokenHealthCheck.ts`, `llm.txt:388`).
2. **Token import from local CLI state**: `claude setup-token` paste; `~/.codex/auth.json`
   read/write (`src/lib/oauth/utils/codexAuthFile.ts`); Cursor `state.vscdb`
   (`src/lib/cursor/tokenExtractor.ts:199-221`); local Antigravity detection (`src/lib/oauth/utils/agyLocalDetect.ts`).
3. **Client impersonation / fingerprinting** (`docs/security/STEALTH_GUIDE.md`):
   - Claude requests carry the full claude-cli header set (`open-sse/config/providers/shared.ts:955-972`:
     `User-Agent: claude-cli/…`, `X-App: cli`, `X-Stainless-*`, `Anthropic-Dangerous-Direct-Browser-Access`).
   - It **re-implements Claude Code's billing fingerprint and the `cch` client content hash** (xxhash64
     with a seed taken from the CLI) so requests "are indistinguishable from claude-cli traffic"
     (STEALTH_GUIDE l.81-112).
   - `claudeCodeObfuscation.ts` **inserts zero-width joiners into names like "opencode", "cursor",
     "cline", "roo-cline"** inside prompts and tool descriptions "so upstream filters cannot grep them"
     (l.114-121).
   - **TLS JA3/JA4 spoofing** through `wreq-js` with a Chrome 124 profile (`open-sse/utils/tlsClient.ts`, l.20-47).
   - It pins exact header order and JSON field order captured from mitmproxy traces of the official
     CLIs (`open-sse/config/cliFingerprints.ts`, l.223-236).
   - Third-party Anthropic relays that accept only Claude Code traffic: `anthropic-compatible-cc-*` (l.125-143).
4. **MITM proxy** (`src/mitm/`): generates a root CA, installs it in the OS trust store (asks for the
   sudo password through the API), edits `/etc/hosts` so the CLI's upstream host (e.g.
   `daily-cloudcode-pa.googleapis.com`, `api.anthropic.com`) resolves to localhost, and serves it from
   `src/mitm/server.cjs` (STEALTH_GUIDE l.240-286). Targets: `src/mitm/targets/{antigravity,claudeCode,
   codex,copilot,cursor,kiro,openCode,trae,zed}.ts`. The direction is *official CLI → OmniRoute*: you
   run the real CLI and its traffic is re-routed to whatever model or combo you choose. There is also a
   Linux TPROXY "transparent decrypt" mode for arbitrary hosts (`docs/security/MITM-TPROXY-DECRYPT.md`).
5. **Account pooling**: many connections per provider with rotation (§3), "quota share" that splits one
   upstream account's 5-hour window across several downstream API keys
   (`docs/routing/QUOTA_SHARE.md:14-25`), and "registered keys" for handing out API keys.
   Ban detection moves dead accounts to a terminal `banned` state (`docs/security/BAN_DETECTION.md`).
6. **Admitted risk**: STEALTH_GUIDE l.154-200 records multiple Google Ultra accounts **suspended for ToS
   violation** when routing through antigravity/agy, and says plainly that the product OAuth session "is
   not authorized for proxy/router use". The dashboard shows a `riskNotice.oauth` warning
   (`src/mitm/targets/claudeCode.ts`, `riskNoticeKey`).

**Verdict**: the subscription and web paths most likely break the Anthropic, OpenAI, Google, GitHub and
Cursor consumer terms. They impersonate the official client, obfuscate the prompt to defeat filters, and
pool accounts. Do not emulate these parts.

## 3. Routing

### 3.1 Entry endpoints (`llm.txt:337-345`, `src/app/api/v1/`)
- OpenAI: `POST /v1/chat/completions` (`src/app/api/v1/chat/completions/route.ts` → `handleChat`
  from `src/sse/handlers/chat.ts`), `/v1/completions`, `/v1/models`, `/v1/embeddings`, images,
  audio, rerank, moderations, ...
- Anthropic: `POST /v1/messages`, `/v1/messages/count_tokens` (tiktoken-based,
  `src/app/api/v1/messages/count_tokens/route.ts:4`).
- OpenAI Responses: `/v1/responses` (plus a websocket variant, `src/app/api/v1/ws`).
- Gemini: `/v1beta/models/...`. Ollama: `/v1/api/chat`, `/api/tags`.
- The source format is detected from the endpoint or body (`open-sse/services/provider.ts:111-180`).
- Every request is authenticated with an OmniRoute API key (`src/sse/services/auth.ts:3930-3973`).

### 3.2 Model naming, aliases, combos
- A direct target is `alias/model`, e.g. `cc/claude-opus-4-6`, `gh/...` (`llm.txt:425`).
  `getModelInfo` / `getCombo` live in `src/sse/services/model.ts:612,771`.
- **Combo** = a named, user-defined ordered list of `provider/model` targets plus a strategy (SQLite table,
  `src/lib/db/combos.ts`). The `model` field can be a combo name. Combos can nest
  (`maxComboDepth`).
- **Virtual auto combos**: `auto`, `auto/coding`, `auto/fast`, `auto/cheap`, `auto/subscription`,
  `auto/thrifty` (subscription → keyless → free → cheap → premium), `auto/<task>:free`, ...
  (`docs/routing/AUTO-COMBO.md:19-51`). These build the pool from every connected provider.

### 3.3 Two levels of selection
1. **Target (model) level**: the combo engine `open-sse/services/combo.ts:814` `handleComboChat`,
   split across 113 files in `open-sse/services/combo/`.
2. **Account level**: inside one provider, `getProviderCredentials()` (`src/sse/services/auth.ts:1032`)
   picks a connection. Default `fallbackStrategy` is `fill-first` (l.2022). `round-robin` is
   sticky LRU with `stickyRoundRobinLimit` (l.2091-2160). There are also session affinity
   (l.2046-2070), API-key preferences, and leases. Connections whose `rateLimitedUntil` lies in the future
   are skipped (l.1506), and `backoffLevel` decays over time (l.1428-1436).

Strategies (`src/shared/constants/routingStrategies.ts:1-24`): `priority, weighted, round-robin,
context-relay, fill-first, p2c, random, least-used, cost-optimized, reset-aware, reset-window,
expiry-first, headroom, quota-weighted, strict-random, auto, lkgp, context-optimized,
cache-optimized, fusion, pipeline, jev`. Account strategies are a subset (l.57-67).

Ordering is one function per strategy (`open-sse/services/combo/applyStrategyOrdering.ts:268-393`):

```ts
const STRATEGY_ORDERERS = {
  random: (t) => orderedOnly(fisherYatesShuffle([...t])),
  "fill-first": (t) => orderedOnly(t),              // keep priority order
  p2c: ...orderTargetsByPowerOfTwoChoices(open, combo.name),
  "least-used": (t, {combo}) => orderedOnly(sortTargetsByUsage(t, combo.name)),
  "cost-optimized": orderByCost,                    // cheapest first (pricing table)
  "reset-aware" | "reset-window" | "headroom" | "quota-weighted": quota-snapshot based,
  "context-optimized": sortTargetsByContextSize,
  "cache-optimized": prompt-cache rendezvous affinity, ...
};
export async function applyStrategyOrdering(strategy, targets, deps) {
  const { ordering } = getStrategyTraits(strategy);
  const orderer = ordering === "declared" || ordering === "auto" ? undefined : STRATEGY_ORDERERS[ordering];
  return orderer ? orderer(targets, deps) : orderedOnly(targets);
}
```

**Auto strategy scoring** (`docs/routing/AUTO-COMBO.md:252-268`) is a weighted sum: quota headroom 0.14,
circuit-breaker health 0.16, inverse blended cost 0.14 (60% input + 40% output price), inverse p95 latency
0.11, task fit 0.08, stability, account tier, context affinity, connection density, and quality
feedback. It adds bandit exploration and "LKGP" (last known good provider) stickiness.

### 3.4 Fallback loop
`dispatchWithCooldownRetry` (`open-sse/services/combo/comboAttemptLoop.ts:233`):
- It walks the ordered targets (l.422). One success resolves `globalPromise`, and the sibling
  requests are aborted (l.440-475).
- **Optional hedging**: it starts the next target after `hedgeDelayMs` (500 ms default) while the first
  is still pending (l.497-512).
- It repeats the whole set up to `maxSetRetries` times. Quota, auth or credit exhaustion is "durable"
  and stays skipped across sets; rate limits are transient and replayed (l.252-282).
- **Decision per status** (`open-sse/services/combo/statusDecisionTable.ts:24-35`): anything other than
  400 → advance to the next target. A 400 that looks like a malformed request → stop. A context-overflow
  or model-scoped 400 → advance.
- Per-target timeouts (`targetTimeoutRunner.ts`), circuit-breaker skip, a "cooldown wait" budget that
  waits for the earliest `retry-after` instead of failing (`comboCooldownRetry.ts`).
- Inside one target, `handleSingleModelChat` (`src/sse/handlers/chat.ts:1608`) runs
  `requestAttemptLoop: while (true)` (l.2014) and moves to the next account of the same provider:
  `excludedConnectionIds.add(credentials.connectionId)` after `markAccountUnavailable` (l.2618-3215).

### 3.5 Rate-limit / quota tracking and cooldowns (three layers, `llm.txt:465-468`)
- **Provider circuit breaker** (`src/shared/utils/circuitBreaker.ts`), with thresholds from
  `PROVIDER_PROFILES` (`open-sse/config/constants.ts:292-330`). OAuth: 8 failures, 60 s reset,
  provider cooldown of 5 min after 10 failures in 15 min. API key: 12 failures / 30 s, 10 min after 15 in 30 min.
- **Connection cooldown**: `markAccountUnavailable` (`src/sse/services/auth.ts:2728`) writes
  `rate_limited_until` and `backoff_level` to the DB. Error rules map status and text to a reason
  (`open-sse/config/errorConfig.ts:126-200`: `429`, "rate limit", "capacity", "overloaded", 5xx →
  backoff). The backoff is exponential, `1000 * 2^level`, capped at 2 min (l.61-65, 221-224). Fixed
  cooldowns: 401/402/404 2 min, `rateLimit` 2 min, geo-block 24 h (l.70-95). OAuth with no retry-after
  waits 60 s. API key uses the provider's `retry-after` header (constants.ts l.292-319).
- **Model lockout** per provider+connection+model with steps 1→2→5→10→20 min
  (`open-sse/config/constants.ts:271`, `open-sse/services/accountFallback.ts`, 2956 lines).
- **Quota telemetry**: per-provider usage fetchers (Codex 5 h window, Claude reset credits, Kiro credits,
  ...) under `src/lib/usage/` and `open-sse/services/*QuotaFetcher.ts`. A preflight check skips
  exhausted accounts (`getProviderCredentialsWithQuotaPreflight`, auth.ts:2371).
- **Ban detection**: keyword list → terminal `banned` state (`docs/security/BAN_DETECTION.md`).

### 3.6 Format translation, tools, streaming
- **Hub-and-spoke through OpenAI format** (`open-sse/translator/index.ts:351`, `translateRequest`):
  "Step 1: source → openai" (l.588-623), "Step 2: openai → target" (l.675-722). Responses go the
  reverse way chunk by chunk (l.1111-1139). Some direct translators skip the hub (l.561).
  Formats: openai, openai-responses, claude, gemini, codex, antigravity, kiro, cursor, clova
  (`translator/formats.ts:2-14`).
- Translators (28k lines in total): `request/openai-to-claude.ts` (1061), `request/claude-to-openai.ts`
  (842), `request/openai-to-gemini.ts` (1116), `request/openai-responses.ts` (1188),
  `response/openai-responses.ts` (1739), `request/openai-to-kiro.ts` (1155), plus helpers for tool
  schema coercion (`helpers/schemaCoercion.ts`, 820), reasoning/thinking replay, and tool-call ID
  normalisation (9-char IDs for some providers). Web executors bolt tool calling onto models that lack it
  with prompt-based tools (`translator/webTools.ts`, `deepseekWebTools.ts`).
- **Executors** (`open-sse/executors/base.ts`, 1964 lines): `buildUrl` / `buildHeaders` /
  `transformRequest` / `execute` (l.784), with refresh-before-request (`needsRefresh` → `refreshCredentials`,
  l.814-836). There are recovery hooks (max-tokens downgrade, unsupported-field strip, reasoning-effort
  fallback in `executors/base/*`). Most providers use `default.ts` (OpenAI-compatible). Heavy custom ones:
  cursor (protobuf, 1886 lines), antigravity (2016), codex (1647), kiro (AWS event-stream, 1264).
- **SSE**: early keepalive frames, stream deadline signals, stream-recovery and checkpoint failover
  when an upstream dies mid-stream (`combo/streamCheckpoint*.ts`, `truncatedStreamFailover.ts`).
  `src/app/api/v1/chat/completions/route.ts:16-22`.

### 3.7 Token counting, caching, cost
- Token counting uses `tiktoken` (dependency) through `src/shared/utils/tiktokenCounter` for
  `count_tokens` and context-window checks.
- The "semantic cache" is an **exact-match** cache: SHA-256 of model + normalised messages + params, and only
  when `temperature === 0` (`src/lib/semanticCache.ts:4-9,328,587-598`). Prompt-cache affinity
  routing keeps a conversation on the account that already holds the provider-side prompt cache
  (`combo/promptCacheAffinity.ts`).
- Cost uses a pricing table synced from **LiteLLM's model price JSON** (`src/lib/pricingSync.ts:16,90`).
  `src/lib/usage/costCalculator.ts` handles cache read and creation tokens (l.79-300). There are call logs,
  usage ledgers, and budgets per API key (`budgetGuard.ts`).

## 4. Storage of credentials and state

- A single SQLite file: `DATA_DIR/storage.sqlite` (`src/lib/db/core.ts:125-129`). The default
  `DATA_DIR` is `~/.omniroute` or XDG/APPDATA (`src/lib/dataPaths.ts:66,140-148`). Backups go to `db_backups/`.
- `provider_connections` table (`src/lib/db/migrations/001_initial_schema.sql:6-43`): `access_token`,
  `refresh_token`, `id_token`, `api_key`, `expires_at`, `priority`, `backoff_level`,
  `rate_limited_until`, `consecutive_use_count`, `provider_specific_data`, ... Cooldown state is
  persisted in the same row as the credential.
- **Field encryption**: AES-256-GCM (`enc:v1:<iv>:<ct>:<tag>`) applies **only if
  `STORAGE_ENCRYPTION_KEY` is set**. Otherwise it is plaintext passthrough (`src/lib/db/encryption.ts`
  header). The key derivation has been changed and migrated before (static vs dynamic salt).
- Other tables: combos, api keys, settings, usage/call logs, quota snapshots, context handoffs, semantic
  cache, memory. 263 migrations in total.
- MITM state: `<DATA_DIR>/mitm/` (root CA key and pid; STEALTH_GUIDE l.254-260).

## 5. Weaknesses and caveats

1. **ToS and account risk**: subscription OAuth reuse, client impersonation (cch hash, header and
   TLS fingerprints), zero-width prompt obfuscation, web-cookie scraping, PoW and challenge solving, and
   account pooling. The repo itself documents Google account suspensions. Anthropic, OpenAI, GitHub and
   Cursor can rotate fingerprints or ban at any time, which is why there is a constant stream of
   "fingerprint update" work (STEALTH_GUIDE l.326-336).
2. **Free capacity is small and unstable** when used legitimately. OpenRouter free is 50 req/day,
   Groq about 200K tokens/day per model, Mistral's free tier is retired, and Gemini limits are
   unpublished. Many tiers need a card or are one-time credits. Many "free" resellers are anonymous
   (`tos: caution`) and some train on prompts (`trainsOnPrompts: true` rows).
3. **Quality varies across fallbacks**: a combo may silently answer from a weaker model. Web scrapers
   lack native tool calling, and tools are emulated with prompts.
4. **Security posture**: credentials are stored in plaintext unless the encryption key is set. A MITM root
   CA is installed system-wide, and the API collects the sudo password. The proxy holds every
   provider token. Supply-chain surface: 106 deps, native addons (wreq-js, tproxy), a postinstall script.
   Treat it as untrusted.
5. **Complexity**: about 1.2M lines and hundreds of issue-numbered patches. Hot files are huge
   (`chat.ts` thousands of lines, `chatCore.ts` 3772, `auth.ts` 3981, `accountFallback.ts` 2956). Hard
   to audit and hard to vendor.
6. **Latency overhead**: admission queues, guardrails, compression, translation, and hedging add
   moving parts in front of every call.
7. **Privacy**: when a request falls back to a third-party reseller, the prompt goes to an unknown operator.

## 6. What we could reimplement in our TypeScript project, and how big each part is

Our current setup is one OpenAI-compatible client pointed at OpenRouter. Most of the legitimate savings
come from a small router in front of several OpenAI-compatible providers plus a few cost habits.

| Piece | What to copy | Rough LOC (ours) | Notes |
|---|---|---|---|
| Provider table | `{id, baseUrl, apiKeyEnv, models[], free?:{rpm,rpd,tpd}}` for Groq, Cerebras, Gemini (OpenAI-compat endpoint `generativelanguage.googleapis.com/v1beta/openai`), OpenRouter, Cloudflare, NVIDIA, Ollama local | 60-120 | All OpenAI-compatible, so one client with a different baseURL each |
| Model alias / combo | `"cheap-coder": ["groq/gpt-oss-120b", "cerebras/...", "openrouter/...:free", "openrouter/paid"]` in agent frontmatter or config | 40-80 | Same idea as `combo.ts` with the `priority` strategy |
| Fallback loop | try targets in order; advance on 429/5xx/timeout/network and on context-overflow 400; stop on other 400s (copy `statusDecisionTable.ts`, 35 lines) | 80-150 | The core of OmniRoute's value |
| Cooldown / backoff | in-memory or SQLite `Map<target, until>`; honour `retry-after`; exponential `1s*2^n`, capped at 2 min; fixed 2 min for 401/402 | 60-120 | `errorConfig.ts:61-95` |
| Multi-key rotation | several keys per provider, fill-first or round-robin, skipping cooled-down keys | 50-100 | Legitimate only for keys you own; do not pool free accounts against a provider's terms |
| Local budget counters | track RPD/TPD per provider from the response `usage`; prefer providers with headroom | 80-150 | Simple version of `headroom`/`quota-weighted` |
| Cost tracking | LiteLLM price JSON lookup × `usage` (plus cache tokens) per turn | 60-100 | We already store metrics per turn |
| Exact response cache | SHA-256 of (model, messages, tools) when temperature is 0 | 40-60 | Little benefit for agents, optional |
| Streaming passthrough | if the client already streams OpenAI SSE, nothing extra is needed | 0-50 | |
| Anthropic ⇄ OpenAI translation (messages, tools, tool_result, thinking) | only needed if we call Anthropic natively or expose `/v1/messages` | 400-900 | Medium. Tool-call ID and schema edge cases are where OmniRoute's 1000-line translators come from |
| Gemini native / Responses API translation | avoid: use the OpenAI-compatible endpoints instead | 800-2000 | Heavy |
| Auto scoring (latency p95, health, cost, bandit) | possible later | 300-600 | Medium |
| Subscription OAuth reuse, CLI fingerprints, cch hash, TLS spoofing, MITM, web-cookie scrapers, PoW solvers | **do not build** | thousands each, plus constant upkeep | ToS-violating and fragile. For Claude, our iteration-3 approach (running the real `claude` CLI headless as an agent) is the sanctioned way to use a subscription |
| Dashboard, MCP, A2A, memory, guardrails, i18n | not needed | n/a | |

**Realistic minimal router**: about 400-700 lines of TS for a provider table, combos, a priority fallback
loop, cooldowns honouring `retry-after`, multi-key fill-first, per-turn cost from LiteLLM prices,
and a small per-provider daily counter. That covers most of the legitimate benefit.

**Faster to adopt than to build**: OpenRouter already provides `models: [...]` fallback and provider
routing with `sort: "price"`. Other easy wins: Groq or Cerebras for fast cheap open models, Gemini Flash
or Flash-Lite through Google's OpenAI-compatible endpoint, local Ollama for low-stakes agents, and
prompt caching on Anthropic models (cache-read tokens are much cheaper).

---

### Appendix A: notable file index

- Entry: `src/app/api/v1/chat/completions/route.ts`, `src/sse/handlers/chat.ts` (`handleSingleModelChat` l.1608, attempt loop l.2014)
- Combo engine: `open-sse/services/combo.ts` (l.814, 856-1451), `open-sse/services/combo/comboAttemptLoop.ts` (l.233-520), `applyStrategyOrdering.ts` (l.268-393), `statusDecisionTable.ts`
- Account selection and cooldown: `src/sse/services/auth.ts` (l.1032, 2022-2160, 2371, 2728)
- Error and backoff config: `open-sse/config/errorConfig.ts`, `open-sse/config/constants.ts:271-330`
- Translators: `open-sse/translator/index.ts` (l.351, 588-722, 1111-1139)
- Executors: `open-sse/executors/base.ts` (l.784), `default.ts`, `github.ts:556`, `kiro.ts`, `cursor.ts`, `antigravity.ts`
- Registry: `open-sse/config/providers/shared.ts:147`, `open-sse/config/providers/registry/*/index.ts`
- Free catalog: `open-sse/config/freeModelCatalog.data.ts`
- OAuth: `src/lib/oauth/constants/oauth.ts`, `src/lib/oauth/providers/*.ts`, `open-sse/utils/publicCreds.ts`
- Stealth and MITM: `docs/security/STEALTH_GUIDE.md`, `src/mitm/`, `open-sse/config/cliFingerprints.ts`
- Storage: `src/lib/db/core.ts:125-129`, `src/lib/db/encryption.ts`, `src/lib/db/migrations/001_initial_schema.sql`

### Appendix B: method caveat
The provider census comes from grepping the first `id:` / `authType:` / `baseUrl:` in each registry
`index.ts`. A few entries report a model ID instead of the provider ID (for example `claude-fable-5`,
`qwen3.8-max-preview`), so treat the counts as ±5%. The full raw list is
`/tmp/claude-1000/-home-amart-multi-agent-orquestration/f6255629-702e-4294-b67c-4b1fd8c74ac2/scratchpad/providers.txt`.

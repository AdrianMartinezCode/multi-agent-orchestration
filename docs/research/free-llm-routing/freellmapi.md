# freellmapi: how it gives "free" LLM access (investigation notes)

Repo: github.com/tashfeenahmed/freellmapi, HEAD `7e99a20` ("chore(desktop): release 0.16.60").
I only read the code. Nothing was installed or run. All paths below are relative to the repo root.

## TL;DR

- **There is no trick.** FreeLLMAPI is a self-hosted **gateway / aggregator**. It stacks the official free tiers of many providers (Google AI Studio, Groq, Cerebras, Mistral, OpenRouter `:free`, NVIDIA NIM, Cloudflare Workers AI, Zhipu, HF router, Ollama Cloud, and so on) behind one OpenAI-compatible `/v1` endpoint.
- **You bring your own key** for almost every provider. Only a handful of anonymous endpoints are used without a key: Kilo Gateway, OVH AI Endpoints, AI Horde, plus a few search and "decision" endpoints. I found **no** OAuth-token piggybacking on Gemini CLI, Qwen or Copilot, and no web-UI cookie scraping.
- **Where the value is:** a large router (`server/src/services/router.ts`, 2.8k LOC) and a fallback loop (`server/src/lib/fallback-loop.ts`, 2.1k LOC). They pick a model by a scored bandit, check per-key RPM/RPD/TPM/TPD counters stored in SQLite, cool down a key on 429, and fail over to the next model. Up to 20 attempts within a 45 s budget.
- **Catalog moat:** the model list and limits come from a **signed remote catalog** (`api.freellmapi.co`). Free installs get it 30 days late. Premium costs $19/yr. The repo's bundled migrations are only a stale baseline.
- **The core for our case is about 600–900 LOC to rebuild:** OpenAI-compatible fan-out to a handful of providers, rate-limit counters, a 429 cooldown and an ordered fallback.

---

## 1. What it is overall

### Layout (npm workspaces, `package.json:4-9`)

| Dir | What | Notes |
|---|---|---|
| `server/` | Express 5 API server, TypeScript | All routing, providers and DB. `server/package.json:23-37` deps: express, helmet, zod, undici, socks-proxy-agent, sharp, ajv, openid-client. SQLite via `better-sqlite3` or `node:sqlite` (`server/src/db/node-sqlite.ts`). |
| `client/` | React 19 + Vite dashboard (`client/package.json`) | Keys page, Models, Analytics, Playground, in 60+ locales (`client/src/i18n/locales/*.json`). |
| `cli/` | `npx freellmapi setup-claude ...` | Writes config for coding agents (Claude Code, Codex, OpenCode, ...) so they point at the gateway. `cli/src/opencode-credential.ts` only rewrites OpenCode's *own* stored credential for the FreeLLMAPI provider. It does not steal tokens. |
| `desktop/` | Electron app that wraps the server and dashboard | Tray app. Ships to the Mac/Windows/Play/App stores (README). |
| `shared/` | Shared TS types (`shared/types.ts`: the `Platform` union, line 59 onward) | |
| `docs/en/architecture/` | Design docs: routing/bandit, quota/cooldown, streaming, degraded mode, catalog sync | |

### How it runs

- Dev: `npm install && npm run dev`. The server listens on :3001 and the dashboard on :5173 (README "Contributing").
- Docker: `Dockerfile` and `docker-compose.yml`. Desktop: Electron, on port 31415 (README FAQ).
- Clients point any OpenAI SDK at `http://localhost:3001/v1` with a "unified key" that the gateway issues.

### Surfaces exposed (`server/src/app.ts:243-356`, `server/src/routes/*`)

- OpenAI: `/v1/chat/completions` (`routes/proxy.ts:1985`), `/v1/completions` (`:1491`), `/v1/embeddings` (`:910`), `/v1/models` (`:354`), plus images, video, audio and rerank.
- `/v1/responses` (`routes/responses.ts`). This is what Codex CLI uses.
- Anthropic `/v1/messages` and `/v1/messages/count_tokens` (`routes/anthropic.ts:593,1492`). This lets **Claude Code** run against the free pool. Claude model names are mapped to `auto` or to a pinned catalog model (`services/anthropic-map.ts:4-23`).
- Gemini `/v1beta` generateContent (`routes/gemini.ts`) and Ollama emulation (`routes/ollama.ts`).
- Admin `/api/*` behind dashboard auth (`app.ts:293-339`).

Scale: 106 `register(...)` calls in `server/src/providers/index.ts`. They include chat, search, TTS and "decision" platforms. The README claims "87 free LLM providers, 1,313 endpoints".

---

## 2. Keys, providers and free-tier limits

### Does it need your own keys? Yes, for almost everything.

Keys are added per platform on the Keys page and stored encrypted in the `api_keys` table (see section 4). A provider can mark itself `keyless`. In that case the gateway inserts a sentinel `'no-key'` key row so routing treats the platform as configured, and the adapter omits `Authorization`:

- `providers/base.ts:256-260`: the `keyless = false` default, documented as "omits the Authorization header".
- `lib/credential.ts:15-18`: `bearerAuthHeader()` returns `{}` for an anonymous credential.
- `services/keyless-defaults.ts:1-80`: a **new install auto-enables** keyless providers after its first catalog sync (`addSentinelKey`).

### Keyless (anonymous) providers found

| Platform | Base URL | Where | Limit assumed |
|---|---|---|---|
| `kilo` (Kilo Gateway) | `https://api.kilo.ai/api/gateway/v1` | `providers/index.ts:377-391` | "200 req/hr per IP" for `:free` routes. **Free prompts are logged for training.** |
| `ovh` (OVH AI Endpoints) | `https://oai.endpoints.kepler.ai.cloud.ovh.net/v1` | `providers/index.ts:431-443` | Documented as "2 req/min per IP per model", stricter in practice. |
| `aihorde` | `https://oai.aihorde.net/v1` | `providers/aihorde.ts:35-71` | Uses the documented anonymous key `0000000000`, lowest queue priority. Slow, 120 s timeout. |
| `halx`, `aisense`, `classifierdev`, `tanod` | (decision-only) | `providers/index.ts:81-84`, `providers/decision-only.ts:7` | Classification "decision" endpoints. They do not serve chat. |
| `parallel`, `keenable` | search APIs | `providers/parallel.ts:21`, `providers/keenable.ts:23` | Web search, not chat. |

Partly anonymous: the `llm7` comment says "anonymous access also works for basic models" (`providers/index.ts:403-406`), but it is registered with a key. For `pollinations`, chat now requires a publishable key (`index.ts:393-401`).

### Main keyed chat providers (base URL, auth, models, assumed limits)

Limits are the seeded columns `rpm_limit, rpd_limit, tpm_limit, tpd_limit, monthly_token_budget`. They come from the `models` table schema (`db/migrations/20260101_000000_legacy_baseline.ts:101-118`) and the seed rows (`:330-375`, `:1099-1409`, `:1647-1716`, `:1907-1958`). Live values come from the remote catalog, so treat these as historical.

| Platform | Base URL / registration | Auth | Example models | Assumed free limits |
|---|---|---|---|---|
| `google` (AI Studio) | `https://generativelanguage.googleapis.com/v1beta`, own Gemini-native adapter `providers/google.ts` (registered at `index.ts:80`, 60 s timeout) | `x-goog-api-key` header (`google.ts:635,716`) | gemini-2.5-pro/flash/flash-lite, gemini-3.5-flash, gemma-4-31b/26b | 2.5-pro 5 RPM / 100 RPD / 250k TPM; 2.5-flash 10/20/250k; flash-lite 15/1000; 3.5-flash 10/20; Gemma-4 15 RPM / 1000 RPD (`baseline.ts:342-344,1388,1684-1685`). Daily reset at **Pacific midnight** (`fallback-loop.ts:342-344`). |
| `groq` | `https://api.groq.com/openai/v1` (`index.ts:88-92`) | Bearer | llama-3.3-70b-versatile, llama-4-scout, groq/compound(-mini), gpt-oss-safeguard-20b | 30 RPM, 1000 RPD, TPM 6k–8k, TPD 200k–1M (`baseline.ts:362-363,1117-1118,1381`). |
| `cerebras` | `https://api.cerebras.ai/v1` (`index.ts:95-99`) | Bearer | gpt-oss-120b, llama3.1-8b, qwen-3-coder-480b (older) | 30 RPM, 1000 RPD, 60k TPM, 1M TPD (`baseline.ts:1111-1112`). |
| `mistral` | `https://api.mistral.ai/v1` (`index.ts:281-285`) | Bearer | mistral-large/small/medium, magistral, codestral, ministral | **2 RPM**, 500k TPM, "~1B tokens/mo Experiment pool" (`baseline.ts:357-360,1396-1397`). |
| `openrouter` | `https://openrouter.ai/api/v1` (`index.ts:288-307`), sends extra `HTTP-Referer` and `X-Title: FreeLLMAPI` headers | Bearer | Only `:free` models: kimi-k2.6:free, deepseek, qwen3-coder:free, nemotron-3-ultra:free, hermes-3-405b:free, ... | 20 RPM / 200 RPD per model, plus an **account-wide cap of 1000 req/day** (`services/ratelimit.ts:613-624`), or 50/day if you bought fewer than $10 of credits. Probes `/api/v1/key` for the credit balance. |
| `nvidia` (NIM) | `https://integrate.api.nvidia.com/v1` (`index.ts:272-278`), `forceSingleToolCall`, 180 s timeout | Bearer | deepseek-v4-flash, qwen3-coder-480b, kimi-k2.6, glm-5.1, mistral-large-3 | 40 RPM **account-wide** (`ratelimit.ts:651-656`). The ToS doc says "evaluation only". |
| `cloudflare` | `https://api.cloudflare.com/client/v4/accounts/{id}/ai/v1/chat/completions` (`providers/cloudflare.ts:77,143`) | key is `"account_id:token"` | @cf/meta/llama-3.1-70b, @cf/nvidia/nemotron-3-120b, gemma-4-26b, kimi-k2.5 | 10,000 neurons/day per account, tracked in `services/cloudflare-neurons.ts` and gated in `router.ts` `selectKeyForModel`. |
| `zhipu` | `https://open.bigmodel.cn/api/paas/v4` or `https://api.z.ai/api/paas/v4`, auto-detected (`providers/zhipu.ts`, `index.ts:333-344`) | Bearer | glm-4.5-flash, glm-4.6v-flash, glm-4.7-flash | 1M TPD (`baseline.ts:369`). |
| `huggingface` | `https://router.huggingface.co/v1` (`index.ts:351-355`) | Bearer | DeepSeek-V4-Flash, Kimi-K2.6, Qwen3-Coder-Next | "$0.10/mo router credit", about 1–3M tokens. |
| `ollama` (Ollama Cloud) | `https://ollama.com/v1` (`index.ts:370-375`) | Bearer | qwen3-coder-next, kimi-k2-thinking, deepseek-v3.2 | GPU-time quota, 1 concurrent model. |
| `cohere` | `https://api.cohere.ai/compatibility/v1` (`providers/cohere.ts`) | Bearer | command-a-reasoning, command-r | 20 RPM / 33 RPD (1000 calls/mo trial). Their ToS doc says **"Avoid"**: Cohere forbids personal use. |
| `modelscope` | `https://api-inference.modelscope.cn/v1` (`providers/modelscope.ts`, `index.ts:652-670`) | Bearer | Qwen3, DeepSeek V4, GLM-5 | About 125 req/day account-wide, capped at 100 (`ratelimit.ts:625-629`). Needs a Chinese real-name Aliyun binding. |
| `llm7` | `https://api.llm7.io/v1` (`index.ts:407-411`) | Bearer (optional) | gpt-oss-20b, llama-3.1-8b-turbo, codestral, GLM-4.6V-Flash | 100 req/hr. |
| `opencode` (Zen) | `https://opencode.ai/zen/v1` (`index.ts:424-428`) | Bearer plus a synthetic `x-opencode-session` UUID (`openai-compat.ts:233-240`) | big-pickle, deepseek-v4-flash-free, minimax-m3-free, ... | 20 RPM / 200 RPD. Since 2026-09 the **free tier only works from inside the OpenCode client**, so the catalog disables those rows (`index.ts:413-423`). |
| `puter` | `https://api.puter.com/drivers/call` (`providers/puter.ts`) | Bearer (Puter account token) | About 100 pinned ids that map to gpt-4.1, gemini-3.x, qwen, glm, kimi, deepseek (`puter.ts:6-108`) | A monthly allowance read from `/metering/usage`. **No tools** (`puter.ts:119`). |
| `requesty` | `https://router.requesty.ai/v1` (`index.ts:558-562`) | Bearer | free models | 200 req/day account-wide, capped at 180 (`ratelimit.ts:630-635`). |
| `navy` | `https://api.navy/v1` (`index.ts:564-574`), spoofed `User-Agent` header | Bearer | various | 150k tokens/day, 20 RPM (`ratelimit.ts:638-642`). Key comes from a Discord dashboard. |

**Other OpenAI-compatible gateways** are registered with only a base URL, and their model rows live in the hosted catalog. These are mostly small third-party resellers or relays:
`bai` (api.b.ai), `anyapi`, `powertokens`, `cheapllm` (cheapllm.shop), `tokenreply`, `radeon` (developer.amd.com.cn), `agnes`, `reka`, `siliconflow`, `routeway`, `bazaarlink`, `ainative`, `aion`, `nara` (needs Telegram verification), `sealion`, `orcarouter`, `unorouter`, `xkiro`, `qianfan` (Baidu), `volcengine` (ByteDance Ark), `longcat`, `xfyun` (iFlytek Spark). All are at `providers/index.ts:170-709`.

Dedicated small adapters (see the `server/src/providers/*.ts` URLs): sail (Responses API with background jobs, "$5/mo with a card attached"), aclide, speka, kenari, kiosapi, typhoon, plugsky, inferbase, simplellm, llmtr, gizmo, blockrun, moondream, jamai, nabh, zro, novai (aiapi-pro.com), freeinference.org, freemodel.in, beatapi, apinex, onomeo, iteracompute, electronhub, experiential, router9, septor, clod, freeai, blaze, lucidity, airforce (api.airforce), dreamprompting, waterfall, logfare, silvr. There are also TTS, search and vision adapters: speechify, rime, cartesia, tavily, exa, firecrawl, brave, and others. Most of them are thin wrappers over `OpenAICompatProvider`, 20–190 LOC each.

### Account-level caps (above the per-model limits)

From `services/ratelimit.ts:613-656`:

```ts
const DEFAULT_PROVIDER_DAILY_REQUEST_CAPS = { openrouter: 1000, modelscope: 100, requesty: 180 };
const DEFAULT_PROVIDER_DAILY_TOKEN_CAPS  = { navy: 150_000 };
const DEFAULT_PROVIDER_MINUTE_REQUEST_CAPS = { nvidia: 40, apinex: 5 };
// override: PROVIDER_DAILY_REQUEST_CAP_<PLATFORM>=N (0 disables)
```

### Is anything reverse-engineered or scraped?

- Searching for `refresh_token|oauth|copilot|cloudcode-pa|chat.qwen|Cookie:` only matched `routes/auth.ts`, which is dashboard OIDC login. **There is no Gemini CLI, Qwen OAuth or Copilot token reuse, and no web-session cookie scraping.**
- `providers/puter.ts` calls Puter's internal `/drivers/call` RPC (`interface: 'puter-chat-completion', driver: 'ai-chat'`, lines 120-122), which is what `puter.js` uses under the hood. It runs on a Puter account token and that account's free allowance. It is not a documented public REST API, so it is mildly grey.
- `providers/aihorde.ts` uses the officially documented anonymous key.

### ToS-grey items to flag

1. **Multi-key round-robin per platform.** `selectKeyForModel` (`router.ts:1702-1880`) walks *all* enabled keys of a platform with a round-robin cursor or by bandit score (`router.ts:1755-1775`). Per-key budgets are scaled by the key count (`router.ts:1228-1231`). The software is built to pool many accounts per provider. The docs tell users "one account per provider" (`docs/en/architecture/00-high-level-index.md:95`), but nothing enforces it.
2. **Per-key egress proxy "so the same provider can be reached from different exit IPs"** (`db/migrations/20260810_000001_api_key_proxy.ts:4-6`, `lib/key-proxy.ts`; socks5 and http are supported). Combined with per-IP anonymous limits (Kilo 200/hr/IP, OVH 2 rpm/IP, Pollinations "one pollen per IP per hour"), this enables IP rotation to multiply anonymous quota.
3. **Client spoofing.** OpenCode free models are locked to the OpenCode client. The authors *tried* sending OpenCode client headers (#1204) and then **reverted** it (`index.ts:418-421`). The synthetic `x-opencode-session` header is still sent. NavyAI gets a forced `User-Agent` (`index.ts:571-573`).
4. **APINex "daily website check-in"** handling (`fallback-loop.ts:380-388`). The user has to visit a website daily to unlock the free quota, and the gateway benches the key and retries.
5. **Cohere** (personal use forbidden), **NVIDIA NIM** (evaluation only), **Google** (new "not for consumer use" clause), **Z.ai** (anti-traffic-redirect clause). The project's own ToS table (`00-high-level-index.md:75-93`) marks these as Avoid or Caution.
6. **Many unknown resellers** (cheapllm.shop, api.airforce, aiapi-pro.com, xkiro, electronhub, unorouter, navy, ...). Where their "free frontier models" come from is unknowable. Sending prompts there is a privacy and data-retention risk. Kilo and OpenCode explicitly use free prompts for training.

---

## 3. How a request is routed

### Entry → chain → key → provider → fallback

```
POST /v1/chat/completions                       routes/proxy.ts:1985
  └─ estimateInputTokens (chars/4 + tool schemas) lib/content.ts:36-50
  └─ resolve "model":
       "auto" | omitted        → active profile chain / fallback_config
       "auto:fast|smart|..."   → global sort alias        router.ts:1551-1600
       "auto:<profile>"        → named chain
       concrete id / group     → pinned (strict) or group chain
       claude-* (Anthropic)    → services/anthropic-map.ts → auto / tier / pinned
  └─ sticky session: same conversation → same model, 30 min TTL
                                                 routes/proxy.ts:183, 287-330
  └─ runFallbackLoop (≤20 attempts, 45 s budget) lib/fallback-loop.ts:88,191,1699
       └─ route(attempt) → routeRequest(...)      router.ts:2423
            orderChain (bandit score or manual priority)
            filter: has key, ctx window, tools/vision/structured, skip sets
            selectKeyForModel → gates → decrypt → lease
       └─ provider.chatCompletion / streamChatCompletion
       └─ on error: recordRetryableFailure → cooldown, skip sets → next attempt
```

### Model aliasing

- `auto`, `auto:<axis>` (smart/fast/cheap/reliable/balanced, `router.ts:1606-1645`), `auto:<profile name>`.
- "Model groups": one logical model served by several providers (`services/model-groups.ts`, `resolveModelGroupCandidates`).
- Claude family names map to `auto` or `tier:pro|mid|normal` (`services/anthropic-map.ts:15-23`).
- Puter keeps an internal map from friendly id to wire id (`providers/puter.ts:6-108`).

### Provider selection algorithm (`router.ts:1204-1430`)

There are two strategies:

1. **`priority`**: the manual order. The chain is densely re-ranked, then a penalty is added: +3 positions per 429 and +1 per failure, capped at 10, decaying by 1 every 2 minutes (`router.ts:338-341, 1317-1360`).
2. **Bandit presets** (`balanced`, `smartest`, `fastest`, `reliable`, `custom`). Reliability is a **Thompson sample from a Beta posterior** over recent success/failure counts. Those counts come from the `requests` table with a 7-day window and a 2-day half-life (`router.ts:900-1120`), optionally seeded by "community priors" from the catalog. The score combines speed (tok/s and TTFB), intelligence (rank and size label), and headroom (monthly budget used, plus how full the rpm/rpd/tpm/tpd windows are):

```ts
// services/scoring.ts:535-542
export function combineScore(inputs, weights) {
  const wSum = weights.reliability + weights.speed + weights.intelligence || 1;
  const base = (weights.reliability*inputs.reliability + weights.speed*inputs.speed
              + weights.intelligence*inputs.intelligence) / wSum;
  return base * inputs.headroom * inputs.rateLimit;
}
// presets services/scoring.ts:50-59
// balanced {rel .5, speed .25, intel .25}; smartest {.35,.1,.55}; fastest {.35,.55,.1}; reliable {.7,.15,.15}
```

Extra details:
- 10 % exploration: a model with fewer than 5 samples is tried first (`router.ts:622-625, 2460-2490`).
- A reliability floor drops chronic failures (`router.ts:1280-1310`).
- Models that reject tools are pushed to the back for 6 h (`lib/tool-capability.ts`).
- Models whose context window does not fit are pushed to the back (`router.ts:2530-2545`).

### Key selection and gates (`router.ts:1702-1880`)

For each candidate model, keys are filtered by `enabled=1 AND status IN ('healthy','unknown')` and by per-key model scope. They are then ordered by round-robin or by a per-key Thompson score (75 % reliability, 25 % speed), optionally re-sorted by remaining quota. Each key must pass these gates in order:

```ts
if (isOnCooldown(platform, model, key.id))            continue; // 429 bench
if (!canUseProvider(platform, key.id))                continue; // provider daily req cap
if (!canUseProviderMinute(platform, key.id))          continue; // provider RPM (nvidia 40)
if (!canUseKeyConcurrency(platform, key.id))          continue; // in-flight leases
if (!canMakeRequest(platform, model, key.id, limits)) continue; // rpm/rpd
if (!canUseTokens(platform, model, key.id, est, limits)) continue; // tpm/tpd
if (!canUseProviderTokens(...))                       continue; // provider daily tokens
if (!checkMonthlyBudget(key.id, est).allowed)         continue;
decrypt → (cloudflare neuron check) → acquireLease → return RouteResult
```

### Rate-limit tracking: SQLite, with an in-memory fallback

- Every request and every token count is inserted into `rate_limit_usage(platform, model_id, key_id, kind, tokens, created_at_ms)` (`ratelimit.ts:268-290`). Rows are pruned after a day.
- Windows are computed with `COUNT(*)` / `SUM(tokens)` over `created_at_ms > now - window` (`ratelimit.ts:292-332`). They fall back to in-memory timestamp arrays if the DB is unavailable (`ratelimit.ts:334-370`).
- The daily window is **UTC midnight**, or Pacific midnight for Google (`ratelimit.ts:39-75`).
- In-flight "leases" count against the windows so that parallel requests don't overshoot (`ratelimit.ts:110-207, 372-392`).
- Headers and quota APIs are observed and stored in `provider_quota_state` and `provider_quota_observations` (`baseline.ts:223-260`), using per-provider `fetchQuota` probes (`base.ts:302-315`).

### Cooldowns on 429 and other errors

- Stored in memory in `cooldowns` (`ratelimit.ts:911`) and persisted to the `rate_limit_cooldowns` table (`baseline.ts:157-164`, `ratelimit.ts:1235-1260`), so they survive restarts.
- Escalation ladder (`ratelimit.ts:944-949`): **2 min → 10 min → 1 h → 24 h** for repeated hits in 24 h. Transient errors get 90 s (`ratelimit.ts:1010`). Without published limits, two 429s in an hour count as "daily exhausted", capped at 10 min (`ratelimit.ts:1065, 1177-1230`). Upstream `Retry-After` is honoured as a floor (`ratelimit.ts:1222-1226`).
- Special cases (`fallback-loop.ts:365-430`): 402 means a day; 403 "model not on tier" means a day; a "daily quota" 429 waits until UTC midnight, or Pacific for Google; an APINex check-in waits 15 min.
- Scope (`fallback-loop.ts:519-600`): the cooldown is per (platform, model, key). For the rest of *this request*, a model-level error skips the model and a 5xx/timeout skips the whole platform. Three distinct model-not-found answers from one platform skip the platform.
- The cooldown-probe job runs every 60 s and re-validates keys on heuristic cooldowns so it can clear them early (`services/cooldown-probe.ts:42, 208`).

### Health checks

`services/health.ts:16-23` validates every key about every 5 min, with ±20 % jitter, a 60 s floor and concurrency 8. Three consecutive failures disable the key. Each adapter implements `validateKey` (`base.ts:300`), usually as `GET /models` or a 1-token chat.

### Retries and time budget

- `FALLBACK_MAX_RETRIES = 20` and `DEFAULT_FALLBACK_TIME_BUDGET_MS = 45_000` (`fallback-loop.ts:88, 191`).
- An optional circuit breaker aborts after N consecutive failures (`fallback-loop.ts:1740-1760`).
- A streaming attempt that sends no bytes for 60 s is aborted and the loop moves on (`fallback-loop.ts:226-262`).
- If the client disconnects, the loop stops retrying (`fallback-loop.ts:1765-1770`).

### Streaming

`docs/en/architecture/03-streaming-pipeline.md` describes it:
- SSE frames from upstream are re-emitted as OpenAI chunks.
- **Failover is possible until the first real content byte is sent.** After that, an in-band error frame is sent (`03-streaming-pipeline.md:12, 81-84`).
- Optional keep-alive comments (`STREAM_KEEPALIVE_MS`).
- Reasoning is held for up to 15 s.
- Tool-call deltas are buffered and repaired at the end (`lib/tool-call-accumulator.ts`).

### Tool calling and format translation

- The internal lingua franca is the **OpenAI Chat Completions** shape (`shared/types.ts` `ChatMessage`, `ChatToolDefinition`). Every provider implements `chatCompletion` and `streamChatCompletion` in that shape (`base.ts:284-298`).
- Gemini translation is in `providers/google.ts`: `toGeminiTools` produces `functionDeclarations` (`:299-320`) and `toGeminiToolConfig` sets `functionCallingConfig.mode` (`:326-345`). `toGeminiContents` maps tool messages to `functionCall`/`functionResponse` and **preserves the Gemini 3 `thoughtSignature`** across turns with a memory cache (`:41-70, 446-560`).
- Inbound Anthropic `/v1/messages` is converted to OpenAI messages, and the result is converted back into Anthropic content blocks and SSE events (`routes/anthropic.ts`, 1.6k LOC). Inbound Gemini `/v1beta` is converted the same way (`lib/gemini-wire.ts`, `services/gemini-map.ts`).
- Robustness hacks for weak free models:
  - `lib/tool-call-rescue.ts:1-36` re-parses tool calls emitted as *text* in 6 dialects: Kimi/DeepSeek tokens, Llama `<function=>`, Hermes `<tool_call>`, bare JSON, dots XML, Claude XML.
  - `openai-compat.ts:242-275` rescues Groq's `failed_generation` from 400 errors.
  - `lib/tool-args.ts` repairs malformed tool arguments against the JSON schema.
  - NVIDIA gets `forceSingleToolCall` (no parallel tool calls).
  - "Strict" platforms (mistral, groq, cerebras) get `reasoning_content` and thought signatures stripped (`openai-compat.ts:330-360`).
  - Puter rejects tools outright (`puter.ts:119`).

### Token counting

There is no tokenizer. It estimates **chars/4** for routing, counting message text, tool-call args and tool schemas (`lib/content.ts:36-50`). Real `usage` from the provider is recorded when present (`routes/proxy.ts:1876, 2994-3010`). If the provider reports a size error ("your request is N tokens"), the estimate is latched and used on the next attempt (`fallback-loop.ts:575-585`).

---

## 4. Storage of keys and state

- **SQLite** (`better-sqlite3` or `node:sqlite`), with 59 migration files under `server/src/db/migrations/`.
- Main tables: `models`, `api_keys`, `requests`, `rate_limit_usage`, `rate_limit_cooldowns`, `fallback_config`, `profiles`, `profile_models`, `settings`, `users`, `sessions`, `provider_quota_state`, `provider_quota_observations` (`baseline.ts:101-260`), plus caches, conversations, logs and backups.
- **Key encryption:** AES-256-GCM. Each `api_keys` row stores `encrypted_key, iv, auth_tag` (`baseline.ts:120-131`, `lib/crypto.ts:7`).
  - The key comes from the `ENCRYPTION_KEY` env var (64 hex chars), which is required in production.
  - In dev, a `.encryption-key` file is auto-generated *next to* the DB with chmod 0600 (`lib/crypto.ts:20-60`).
  - Decrypted keys are cached in memory (`router.ts:1694`).
  - There is a rotation script at `server/src/scripts/rotate-encryption-key.ts`.
  - Per-key proxy URLs are encrypted the same way.
- Router settings (strategy, weights, cooldown ceiling, Anthropic map, applied catalog JSON, license key) live as rows in the `settings` key/value table.
- **Catalog:** `services/catalog-sync.ts:28-60` pulls a catalog from `https://api.freellmapi.co` twice a day, verified with a pinned **Ed25519** public key. Premium license holders get the live tier. Others get a monthly snapshot (models appear 30 days late). It is applied only if newer than `MIN_CATALOG_VERSION = '2026.06.07'`. `CATALOG_BASE_URL` can point at a self-hosted catalog.

---

## 5. Weaknesses and caveats

1. **Quality degrades during the day.** The project says so itself (`00-high-level-index.md:64-73`): the top models (Gemini Flash, DeepSeek, Kimi) have the smallest daily caps. Once they are spent, routing drops to smaller models until UTC midnight. For a multi-agent system, **the same agent may get a different model on each turn**. Sticky sessions (30 min TTL) only partly help.
2. **Limits are tiny per key.** Examples: Gemini 2.5/3.5 Flash at 20 RPD, Mistral at 2 RPM, OpenRouter at 1000 req/day total across all free models, Groq at 6–8k TPM. Groq's TPM excludes any request carrying a large agent prompt: Claude Code's tool schemas alone are about 16k tokens (`lib/content.ts:39-42`). Context windows are often capped well below what the model supports.
3. **Tool-call reliability is poor on many free models.** Hence 380 LOC of dialect rescue, schema repair, tool-rejection benching, single-tool-call forcing, and the 400 `failed_generation` rescue. Failing over mid-conversation also breaks provider-specific state (Gemini thought signatures, reasoning content). A real agent loop will see more malformed calls and refusals.
4. **Latency is highly variable:** 15 s to 180 s timeouts, cold starts of 20–90 s on reasoning models, AI Horde queues, up to a 45 s failover budget. Fast free tiers (Groq, Cerebras) have the tightest TPM.
5. **The catalog goes stale quickly.** Providers change or kill free tiers weekly; this repo has migrations removing GitHub Models, SambaNova, Moonshot, MiniMax and Auray, and OpenCode's free tier was locked to its own client. Without the paid live feed, a free install runs 30 days behind and hits 429/403s.
6. **Privacy and ToS:** free tiers often train on your data (Kilo, OpenCode, Google free tier). The many unknown relays are a data-exfiltration risk. Pooling keys or rotating IPs would breach several ToS.
7. **The complexity is real.** The core routing alone is about 10k LOC (router 2.8k, fallback-loop 2.1k, ratelimit 1.9k, proxy route 3.6k), each full of issue-numbered edge cases. Most of that complexity comes from 80+ unreliable endpoints. With 5–6 well-behaved providers you don't need it.
8. **Token estimation is chars/4.** That is fine for gating but inaccurate for CJK text and code.

---

## 6. What would be small to reimplement in our TypeScript project

We already have an OpenAI-compatible client and SQLite (`better-sqlite3`). Most providers worth having speak the OpenAI wire format: Groq, Cerebras, Mistral, OpenRouter `:free`, NVIDIA NIM, Zhipu, HF router, Ollama Cloud, LLM7. Google AI Studio also has an **OpenAI-compatible endpoint** (`https://generativelanguage.googleapis.com/v1beta/openai/`), so we could skip a Gemini-native adapter entirely, although this repo uses the native one for thought signatures.

| Piece | What to build | Rough LOC |
|---|---|---|
| Provider table | Config file or markdown: `{ name, baseUrl, apiKeyEnv, models: [{ id, rpm, rpd, tpm, tpd, ctx, tools: bool }] }` for 4–6 providers | 60–120 (mostly data) |
| OpenAI-compat call | Reuse our existing client with a per-provider `baseURL` and headers (OpenRouter Referer/X-Title) | 30–60 |
| Usage ledger and gates | `rate_limit_usage` table plus `canMakeRequest` / `canUseTokens` over 1-min and daily windows (UTC; Pacific for Google). Mirror of `ratelimit.ts:268-410` | 100–150 |
| Cooldowns | Table `(provider, model, until_ms)`. 429 → `max(Retry-After, ladder[hits])` with ladder 2m/10m/1h/24h; 402/403 → 24 h; daily quota → midnight. Mirror of `ratelimit.ts:944-1230` and `fallback-loop.ts:365-430`, simplified | 80–120 |
| Fallback loop | An ordered candidate list per agent (explicit chain in `agent.md` frontmatter, e.g. `models: [groq/llama-3.3-70b, cerebras/gpt-oss-120b, openrouter/...:free]`). Try each candidate whose gates pass. On 429/5xx/timeout, cool down and try the next. Max N attempts or a time budget | 80–150 |
| Token estimate | chars/4 including tool schemas (`lib/content.ts:36-50`) to skip models whose ctx/TPM won't fit | 15–25 |
| Error classification | Map status and body to rate_limit / daily_quota / auth / model_not_found / provider_down / context_too_large | 60–100 |
| Tool-call text rescue (optional) | Hermes `<tool_call>` and Llama `<function=>` parsers, schema-gated | 100–200 |
| Simple scoring (optional) | Success/failure counts and latency from our existing turn metrics. Demote failing models (priority plus penalty, `router.ts:1317-1360`) rather than a full Thompson bandit | 50–100 |
| Per-turn model pinning | Keep the same model for a thread while it is healthy (like sticky sessions) to avoid mid-thread dialect switches | 20–40 |

**MVP total: about 450–750 LOC**, or 600–900 with tool-call rescue and scoring. That is roughly 5 % of freellmapi's router stack.

The parts that are **not worth emulating**: the 80-provider zoo, the signed remote catalog, the Anthropic/Gemini/Ollama inbound wire translation (we control our own clients), multi-key pooling and per-key proxies (ToS-grey), Thompson sampling, community priors, quota-forecasting dashboards, media and search endpoints.

**Practical alternative:** run freellmapi itself locally (Docker) and point our OpenAI-compatible client at `http://localhost:3001/v1` with `model: "auto"` or a named chain. That costs zero code. But we take on its unpredictability: models vary by turn, tool calls are weaker, and limits run out by the end of the day. We would also be trusting untrusted third-party code with our keys.

**Cost note for our use case:** we pay because OpenRouter paid models are billed. Even with the gateway, OpenRouter's free models are capped at 1000 req/day per account across *all* `:free` models, and 20 RPM. A multi-agent system that makes many tool-loop calls per message will exhaust a single-account free stack in hours. Realistic sustained capacity per provider account is about 1k–15k requests/day, which suits hobby or dev loops, not heavy agent swarms. The smart hybrid is a free chain for cheap or low-stakes agents, with a paid OpenRouter fallback as the last chain entry.

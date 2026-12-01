# 0016. Default model: `nvidia/nemotron-3-ultra-550b-a55b:free`

- Status: accepted
- Date: 2026-12-01
- Supersedes: the provisional default model in [0013](0013-openai-client-tool-format.md)

## Context

ADR 0013 picked `google/gemma-4-31b-it:free` as a provisional `default`, to be checked with `pnpm smoke:model` once a key existed. With a key, both Gemma 4 free models returned `429 ... temporarily rate-limited upstream` (`limit_source: upstream_provider_shared_pool`). The same planner prompt and `TOOL_SPECS` were sent to the other free models listing `tools` support.

| Model | Result |
| --- | --- |
| `nvidia/nemotron-3-ultra-550b-a55b:free` | correct `send_message`, 1.2 s |
| `nvidia/nemotron-3.5-super-vl:free` | correct `send_message`, 1.5 s |
| `nvidia/nemotron-3.5-lightning:free` | correct `send_message`, 1.7 s |
| `baidu/ernie-5.5-flash-preview:free` | correct `send_message`, 2.2 s |
| `google/gemma-4-26b-a4b-it:free`, `google/gemma-4-31b-it:free` | 429 |

## Decision

`default` → `nvidia/nemotron-3-ultra-550b-a55b:free`. It passed `pnpm smoke:model` and the full iteration 1 manual checklist (E6). `local` (Ollama `qwen3:8b`) stays unverified.

## Consequences

- Free models come and go and share rate limits; when `default` starts failing, rerun the comparison and change one line in `config/models.json`.
- The runtime section of the system prompt now says the `[from x]`/`[to x]` history prefixes send nothing: in the manual run planner wrote `[to writer] ...` as text instead of calling `send_message`.

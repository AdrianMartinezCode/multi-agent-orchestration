# 0177. Claude 5.6 through the SDK's aliases, and fallback models

- Status: accepted
- Date: 2026-12-24
- Amends: [0047](0047-claude-effort.md), [0053](0053-turn-metrics.md), [0068](0068-agent-sdk-runner.md)

## Context

The human asked for the models and options Claude Code now offers, such as Opus 5.6. Agents name their model by alias (`opus`, `sonnet`), and the `claude` binary decides what an alias means. SDK agents run the binary bundled with `@anthropic-ai/claude-agent-sdk`, which was pinned at 0.3.337 (Claude Code 2.1.337); the 5.6 models came with 2.1.354. One real call per alias on 0.3.357 answered with `claude-opus-5-6`, `claude-sonnet-5-6`, `claude-haiku-5-5` and `claude-fable-5-2`.

Three things in the runners did not fit the newer models:

- Claude turns stored no model, so after an alias moves nothing says which model did a turn.
- A model can refuse a request. The result then has `stop_reason: "refusal"`, possibly as a `success` with no text, which would commit an empty answer.
- Leaving `settingsDelivery` unset is deprecated in the SDK.

## Decision

- **The SDK is pinned at 0.3.357, and agents keep the aliases.** Updating the SDK is what moves every agent to a new generation. An agent that must stay on one model names its full id.
- **`fallback_model:` in `agent.md`**, a model or a list, for the two Claude runners (`fallbackModel`, `--fallback-model`). Claude Code tries them in order when `model` is overloaded or unavailable, and tries `model` again on the next turn. `model:` stays a single name for Claude agents: a list there is a chain run by our own router (ADR 0062). No agent sets it yet.
- **A turn's metrics store the model that wrote the agent's latest reply**, by full id. A subagent's model and the `<synthetic>` messages Claude Code writes itself do not count.
- **A turn that ends in a refusal fails at once**, with the model, category and explanation from the `model_refusal_no_fallback` message. It is not retried, because the same request would be refused again. The message alone does not fail the turn, since a subagent's refusal may send it too; the result's `stop_reason` decides. When Claude Code switches model after a refusal by itself, the turn goes on and stores the model it switched to.
- **`settingsDelivery: "initialize"`** for the bundled binary: the settings go over stdin and are confirmed before the first prompt. A real run checked that a `permissions.deny` rule holds with it. A custom `bin` gets `"argv"`, because it may be older than 2.1.327 or a stand-in (`--claude-bin`).

## Consequences

- Every agent on `opus` or `sonnet` runs on 5.6 once the server is updated. Their `effort:` values were chosen on the 5.5 models and are unchanged; the evals can show whether they still fit. Claude Code's own default effort on the 5.6 models is `medium`.
- Opus 5.6 needs 30-day data retention. An account under zero data retention must name `claude-opus-5-5`.
- `runner: claude-cli` and the reaction reader (ADR 0172) use the `claude` installed on the machine, so their aliases move with `claude update`, not with the SDK.
- The metrics view by model now includes Claude turns. Turns stored before this have no model.
- Fast mode is left out: it is not offered for Opus 5.6 on the Claude API.

# 0001. Own agent loop, library only for model calls

- Status: accepted
- Date: 2026-12-01

## Context

Agent frameworks (LangChain, the Claude Agent SDK and similar) bundle the loop, persistence and messaging. Those are exactly the parts this project wants to understand and control: durable inboxes, gating every action, and folder-based agents.

## Decision

We write our own `Agent` class and loop: claim a message, build context from the agent folder, call the model, run tool calls, send messages, save state, mark done. A library is used only for model calls, wrapped by a `ModelAdapter` interface. Iteration 1 uses one OpenAI-compatible client (OpenRouter or Ollama) plus a `FakeModel` for tests. No LangChain, no Claude Agent SDK.

## Consequences

- Full control over persistence, gating and messaging; the loop is small and testable with `FakeModel`.
- We maintain tool-call parsing, retries and streaming handling ourselves where the client does not.
- Swapping model providers only touches the adapter.

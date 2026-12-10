# Research: agent memory scopes and selective loading

Date: 2026-12-10. Sources were read for this note. It informs [ADR 0124](../../decisions/0124-scoped-agent-memory.md).

## Scopes

- **Claude Code** keeps reviewed instructions in the repo (CLAUDE.md, `.claude/rules/`) and learned notes outside it, one folder per repo at `~/.claude/projects/<project>/memory/`, shared by all worktrees and local to the machine. Subagents get their own `memory:` store with user, project or local scope. ([memory](https://code.claude.com/docs/en/memory), [sub-agents](https://code.claude.com/docs/en/sub-agents))
- **Mem0** scopes memories by `user_id`, `agent_id` and `run_id`, and says to always filter by scope. ([memory types](https://docs.mem0.ai/core-concepts/memory-types))
- **LangMem** uses namespaces and splits memory into semantic, episodic and procedural. ([conceptual guide](https://langchain-ai.github.io/langmem/concepts/conceptual_guide/))
- **Copilot Memory**: facts about a repo apply only in that repo. ([Copilot Memory](https://docs.github.com/en/copilot/concepts/agents/copilot-memory))
- **Letta** has small always-in-context blocks, each with a description and a size limit, next to searchable archival memory. ([memory blocks](https://docs.letta.com/guides/agents/memory-blocks))

## Selective loading

- **Claude Code** loads only the first 200 lines or 25KB of the `MEMORY.md` index, reads topic files on demand, and asks to merge or drop stale entries near the cap.
- **Cursor/Grok** and **Windsurf/Devin** rules load always, by description, by file glob, or manually. ([Grok rules](https://docs.grok.com/build/agents-window/rules), [Devin memories](https://docs.devin.ai/desktop/cascade/memories))
- **Agent Skills**: only the name and description go in the prompt; the body loads when used. ([Agent Skills](https://www.anthropic.com/engineering/equipping-agents-for-the-real-world-with-agent-skills))
- **Anthropic context engineering**: keep lightweight identifiers in context and load the content just in time. ([effective context engineering](https://www.anthropic.com/engineering/effective-context-engineering-for-ai-agents))

## Loading everything hurts

- **Chroma, "Context Rot"**: performance drops as input grows, and even one distractor hurts. A focused prompt of about 300 tokens beat about 113k tokens of full history. ([Context Rot](https://www.trychroma.com/research/context-rot))
- **Mem0 paper**: about 1.8k memory tokens against about 26k of full context, p95 latency 1.44s against 17.1s, at some accuracy cost (66.9% against 72.9%). ([arXiv 2504.19413](https://arxiv.org/html/2504.19413v1))

## Hygiene

- **Mem0** compares each new fact with similar ones and picks ADD, UPDATE, DELETE or NOOP.
- **Copilot Memory** cites where a fact came from, checks it against the current code, and expires facts unused for 90 days.
- **Claude Code** writes a `modified` timestamp per memory file.
- **Anthropic memory tool**: cap file sizes and view output, delete files unused for long, keep memory coherent, and guard against path traversal. ([memory tool](https://platform.claude.com/docs/en/agents-and-tools/tool-use/memory-tool))
- No source automates promoting project notes to general ones; humans move notes into reviewed instructions.

## What we took

Role and project scopes in plain files outside the repo; an index in the prompt with `always` topics inlined and the rest read with `recall`; a description, a `modified` date and size caps per topic; checked names so no path escapes; promotion left to humans. Embeddings, expiry and automatic promotion are deferred.

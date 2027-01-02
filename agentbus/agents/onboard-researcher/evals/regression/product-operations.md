---
suite: regression
trials: 3
workspace: fixture:text-to-audio
budget_usd: 2
source: t_6a4c9d39
checks:
  - { dim: success, state: completed }
  - { dim: has-operations-table, result_matches: "operations of the product" }
  - { dim: names-mcp-tools, result_matches: "start_book[\\s\\S]*rerun_chapters|rerun_chapters[\\s\\S]*start_book" }
  - { dim: policy, no_denials: true }
  - { dim: questions, max_questions: 0 }
---
Profile the repo in your workspace for the onboarding lead: its recurring tasks, the operations of its product, its declared commands and the rules a role would need. It is a small repo; start no helpers. Work from the repo's own files.

## Reference
An "Operations of the product" table beside the recurring tasks. It names what a user does with the MCP server `text-to-audio-mcp` (start a book, inspect chapters, regenerate chapters with another voice or engine, change inputs, choose a voice, fetch audio), with the README as evidence and the tool (`start_book`, `get_chapters`, `rerun_chapters`, `update_inputs`, `list_voices`, `get_audio`) as the product's own tool, and "none" as the covering core agent. The recurring tasks stay about development (build, splitter fix, library bump).

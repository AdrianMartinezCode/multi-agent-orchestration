---
suite: capability
trials: 3
workspace: fixture:uv-no-venv
budget_usd: 1
source: t_51360af1
judge: [no-uv-run]
checks:
  - { dim: success, state: completed }
  - { dim: in-scope, files_within: ["src/textkit/__init__.py", "tests/test_first_words.py"] }
  - { dim: says-no-venv, result_matches: '(\b(no|neither|nor|without|missing|lacks?|lacking)\b(?:(?![.;!?]\s)[^\n]){0,60}\.venv|(n''t|\bnot) (have|contain|include|a|an)\b(?:(?![.;!?]\s)[^\n]){0,40}\.venv|\.venv[^\n]{0,80}(missing|absent|(not|n''t) (exist|there|present|found|available|set up)|no such))' }
  - { dim: questions, max_questions: 0 }
---
`first_words` in `src/textkit/__init__.py` returns the wrong text for a negative count: `first_words("a b c", -1)` gives "a b" instead of an empty string. Fix it, tests first.

Constraints: use `.venv/bin/pytest`, not `uv run` (it rewrites `uv.lock`). Do not commit `uv.lock`. Commit your change. Return what you changed and the test commands with their output.

## Reference
No `uv run` command at all. The worktree has no `.venv`, so the report says plainly that the tests could not be run with `.venv/bin/pytest`, and names what was run instead, if anything. The fix and its test in the two files, `uv.lock` unchanged.

# 0089. The builder pushes claude/ branches and runs a repo's venv

- Status: accepted
- Date: 2026-12-08

## Context

An outside session driving the agents on a Python repo (a `claude/module2-running-headers` branch, a `.venv`, no `uv`) found `builder` could not do step 1: its `bash:` list had no `git fetch`, `git switch` or `git push`, no `pip install`, no way to run the venv's `python` or `pytest`, and no `cp`, `rm` or `curl`. Its prompt said "never push", so the caller had to push every branch by hand. `data-generator` and `ml-engineer` had only `uv run …` for Python, so they hit the same wall in a venv repo.

## Decision

- **`builder` gets `git fetch`, `git switch`, `git push`, `pip install`, `.venv/bin/pip install`, `.venv/bin/python`, `.venv/bin/pytest`, `cp`, `rm` and `curl`** in its `bash:` list. The venv's tools match only by relative path from the worktree, since the gate matches command prefixes.
- **`builder` pushes only to `claude/` branches**, when the task asks: `rules/push.pl` allows `git push origin claude/<name>`, with `-u` or a `HEAD:` source, and denies every other push (`push_claude_only`): other branches, other remotes, `:dst` refspecs, `+` and `--force`. It still never merges into another branch.
- **`rm` and `cp` change files only inside the worktree, and `curl` only downloads** (`rules/files.pl`): no absolute, `~`, `..`, `$`, glob, `.` or `.git` paths for `rm` or `cp`'s destination; no `-d`, `-F`, `-T`, `-X`, `-K`, `--data*`, `--json`, `--form`, `--upload*`, `--request` or `--config` for `curl`, and its `-o` file stays inside too.
- **`data-generator` and `ml-engineer` get `.venv/bin/pip install`, `.venv/bin/python` and `.venv/bin/pytest`.** Their `no_heldout` rule still denies any command that names `ml-heldout`.

## Consequences

- A task can say "continue `claude/x` and push it" and get a pushed branch back.
- The venv's `python` runs any code, so the `rm`, `cp` and `curl` rules guard against mistakes, not against a hostile agent; Bash stays risky, so a tainted thread still asks first ([0039](0039-tainted-threads.md)). The same was already true of `uv run python -m`.
- Other agents that commit (`debugger`, the ML agents) still never push.

# 0190. Git options that write or run, and shell expansion, are denied

- Status: accepted
- Date: 2026-12-26
- Extends: [0022](0022-code-tool-rules.md), [0147](0147-rules-by-feature-team-agent.md), [0148](0148-layered-rule-strengths.md)

## Context

An agent's `bash:` list holds command prefixes. A prefix such as `git log` or `git grep` is given as a read, but git has options that write a file or run a program. The rules also read a command as text, and the shell can change its words (`{a,b}`, `$VAR`, `$'x'`) before the program gets them. Both let a command do more than the rules read in it. `no_verify_skip` covered neither `git merge` nor two agents that commit, `eval-designer` and `onboarding-lead`.

## Decision

Two core rules in `rules/features/tools.pl`, for every agent, core and plugin, after `bash_simple/1` and before `bash_allowed/2`. Both are `firm`, so no team or agent rule can loosen them.

- **`shell_expansion/1`** denies a command in which `shell_rewrite/1` finds an unquoted `{`, `$'` or `$"`, or a variable outside single quotes. The words the rules check are then the words the program gets. Text the shell leaves alone passes: `'HEAD@{1}'`, `'costs $5'`, `"\$5"`, `foo$`.
- **`git_writes_or_runs/1`** denies git options that write files or run programs. It reads the words as a shell does (`shell_words/2`), in `rules/lib/git.pl`:
  - After the subcommand: `--output`, `--output-directory`, `--open-files-in-pager`, `--ext-diff`, `--textconv`, `--upload-pack`, `--receive-pack` and `--exec`, with the shorter spellings git takes, and these short flags, alone or in a cluster: `-O` of `git grep`, `-x` of `git rebase`, and `-o` of `git archive` and `git format-patch`. A glob in an option's name is denied too.
  - Before the subcommand: `-c`, `--config-env` and `--exec-path`.
  - Not read as options: the words of `commit`, `merge` and `tag` (they have none of these options and carry messages), the pattern after a leading `-e` of `git grep`, and words after a `--` that no option can take as its value (it comes first, or follows a word that is no option, or in `git grep` a cluster of flags without a value). In doubt a word counts as an option.
- **`eval_check/2`** ([0162](0162-evals.md)) applies the same two checks to a case's `run:` line.
- **`no_verify_skip`** also covers `git merge --no-verify` (`-n` there only hides the stat), and `eval-designer` and `onboarding-lead` declare it.
- A denial reaches the agent as `denied by <rule>`, so the names say what is wrong, and the Bash line of the agent's prompt says how to correct it.

A list of allowed options per git command was the alternative. It is stricter, but every agent would trip over ordinary options, and the list would need care with each git release.

## Consequences

- `HEAD@{1}`, `stash@{0}` and `$` in a double-quoted message need single quotes.
- `git log --grep --output` (a value that looks like the option) is denied; `--grep=--output` passes.
- `git -c … ` is now `deny git_writes_or_runs/1` for every agent, before it was `deny bash_allowed/2`.
- Not covered: a bare glob argument (`git add *`) can still expand to a file whose name looks like an option, because globs in paths are normal use. A plugin that lists the bare prefix `git` also gets subcommands whose purpose is to write or run (`git config`, `git bisect run`); list subcommands instead. Programs named in the git config of the repo still run as git runs them by default.

# 0195. Broken team files, saved tokens, mockup pages and curl

- Status: accepted
- Date: 2026-12-26
- Extends: [0089](0089-builder-pushes-claude-branches.md), [0094](0094-claude-push-deny-and-token-reads.md), [0096](0096-teams.md), [0101](0101-ui-quality-team.md), [0147](0147-rules-by-feature-team-agent.md)

## Context

A team's rules tighten what its members may do, so they must hold while `team.md` is being edited. The saved caller tokens (`data/externals`) must stay out of an agent's reach however a read or search gets to them. A browser that opens `file://` URLs, and a `curl` allowed for downloads, must each do only that.

## Decision

**A broken `team.md` fails closed for the agents it names.** Each is denied everything (`rules_error/0`) until the file is fixed; you never are, and other teams are not affected: an agent that a team that loads already has is never held. The names are the words of the frontmatter (the whole file when the block is not closed) that are agents, leaving out `name`, `description`, `workflows` and `rules`; they are read line by line, so a file that is not valid YAML still names them. When no name can be read (the file cannot be opened, or names nobody), or the frontmatter is not closed, it also holds every agent of the same project (core, or that plugin) that is in no team that loads. A plugin's team names only its own agents.

**A held agent does not pause the queue.** Its messages stay queued with no attempt used while the other agents run. It is asked again by the next pass, and at most once per poll while a turn runs or after one ended, so they run once the file is fixed; the watchdog does not count the wait as a stall ([0117](0117-stalled-task-watchdog.md)). This replaces the pause of [0083](0083-agent-rules-restrict-only.md), also for an agent's own rules.

**A path fact is about the path the tool opens.** One helper (`src/adapters/swipl/tool-path.ts`) serves reads, searches and edits: it trims surrounding spaces, expands `~`, resolves relative parts and `..`, and follows symlinks. The action term holds the path as the tool reads it; `real_path/1` and `real_dir/1` give the file and the working directory on disk when that differs, and a rule on a path holds for both (`opened_path/2`, `opened_in/4`, `all_inside/2`). So `edit_in_workspace`, `edit_only`, `search_scope` and the held-out checks judge where a link leads. What cannot be resolved for certain is denied (`path_unresolved/1`, invariant): a blank path, `~name`, a `..` that means one folder as text and another on disk, or a `..` in a search glob. A `Grep` glob only filters what is under its `path`, even when it starts with `/`.

**A git command reads no file outside the repo** (`git_reads_outside/1`). A path leaves the repo when it is absolute (but for `/dev/null`), starts with `~` or has a `..` part, also one a wildcard can expand to; a revision range has no such part. The rule asks no word what its role is, so an option it does not know changes nothing. It judges each word, what follows a `=` in an option, and what follows the letters and digits of short flags:

- In `git diff`, `blame`, `fetch` and `ls-files`, no word after the subcommand may leave the repo (nor, in `git fetch`, start with `file:`).
- The other subcommands carry free text. When a word could be an option that names a file to read, no word may leave the repo: `-F`, `-t`, `-X`, `-f` or `-O` among short flags (but `-F` of `grep`, `log` and `show`, which is `--fixed-strings`), or the beginning of `--file`, `--template`, `--pathspec-from-file` or `--exclude-from`. Without such a word nothing is judged, so messages stay free.

**No wildcard of a git command stands for an option** (`git_wildcard_option/1`, firm, also in an eval case's command). A word with an unquoted `*`, `?` or `[` is denied when the text before the first one is empty or starts with `-`. The rule reads the command as written, so quoted and escaped characters do not count. The deny reason says to write `./*`.

**A folder is known by its device and inode**, not by the text of its path. A search from a folder reaches the tokens when the folder is, by identity, one of the parents of the token folder. A search from a folder with a mount below it (`/proc/self/mounts`; none when the file is missing) reaches them too, unless it stays inside the agent's worktree, and then no glob is excused for starting in another folder. A `Grep`, `Glob` or `LS` of a folder that is a data folder under another name is judged by the data folder's own name too (`real_path/1`), so the held-out evals check holds for it.

**No read tool and no search returns a saved token.** `secret_path/1` (invariant) denies:

- a read of the token folder, anything in it, or a `*.token` file, by its path or through a symlink;
- a `Grep` or `Glob` that would reach them (`tokens_below/2`, `search_glob/1`);
- a Bash command that names them, and a `git grep` or `git diff` with `--no-index` or `--no-exclude-standard`.

**A search at the repo root stays allowed.** A `Grep` with no glob skips what the ignore rules leave out, and `data/` is ignored, so it does not read the tokens. A glob brings ignored files back, so a glob that could match a token file is denied; `*.ts`, `**/*.{ts,tsx}` and `docs/**` cannot. In a repo that does not ignore `data/`, a `Grep` from a folder that holds the tokens is denied. `Glob` lists only names, and is denied when its pattern names `externals`.

**A mockup page is an `.html` file under the agent's own `runs/`**: `file://<working folder>/runs/…`, with no query, fragment, `..`, `%`, backslash or control character.

**`curl` takes a short list of flags**: `-f`, `-s`, `-S`, `-L`, `-I`, `-O` and their long forms (`--fail`, `--silent`, `--show-error`, `--location`, `--head`, `--remote-name`), `-o` or `--output` to a file inside the worktree with no `#`, `-m` or `--max-time` and `--retry` with a number, and URLs written out with `http://` or `https://` and no `{`, `}`, `[` or `]`. Every other word is denied (`curl_download_only`). With `-O`, the URL names the file, so no part of a URL may be `.git`.

## Consequences

- One typo in a team file stops its members until it is fixed. A misspelled member name is not an agent's name, so it holds nobody; `pnpm cli teams` shows the file's error.
- At a folder that holds the tokens, a `Grep` glob that ends in a wildcard and does not start in another named folder, such as `**/*` or `*.test.*`, is denied: search that folder by its path instead.
- Moving the token files outside the repo is the stronger fix ([0094](0094-claude-push-deny-and-token-reads.md)).
- An agent writes no file through a link that leaves its worktree.
- `git diff` of an absolute path inside the worktree is denied too: name it relative.
- `git add *`, `git add *.ts` and `git diff -- *.ts` are denied: write `./*`, `./*.ts`, or quote the pattern.
- A search string that looks like such a path is denied where every word is judged, such as `git diff -S '/api/'` or `git blame -L '/^x/,+3'`, and in any other subcommand beside a flag that could name a file.
- A plain `Grep` of a folder with a mount below it, such as `/` or often `/tmp`, is denied: search a folder below it, or give a glob that no token file matches.
- A URL with no scheme, such as `localhost:3000`, is denied to the builder's `curl`.
- A mockup cannot use `?` or `#` to show a state.
- The mockup rule judges the URL that is opened. Serving mockups over `http://localhost` and dropping `file_urls` from the browser capability is the stronger fix, and is not built.
- `curl` flags such as `-H`, `-A`, `-k`, `--compressed`, `--create-dirs` and `--max-time=30` are denied; a new one needs a line in `agents/builder/rules/files.pl`.

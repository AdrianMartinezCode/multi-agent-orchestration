# 0195. Broken team files, saved tokens, mockup pages and curl

- Status: accepted
- Date: 2026-12-26
- Extends: [0089](0089-builder-pushes-claude-branches.md), [0094](0094-claude-push-deny-and-token-reads.md), [0096](0096-teams.md), [0101](0101-ui-quality-team.md), [0147](0147-rules-by-feature-team-agent.md)

## Context

A team's rules tighten what its members may do, so they must hold while `team.md` is being edited. The saved caller tokens (`data/externals`) must stay out of an agent's reach however a read or search gets to them. A browser that opens `file://` URLs, and a `curl` allowed for downloads, must each do only that.

## Decision

**A broken `team.md` fails closed for the agents it names.** Each is denied everything (`rules_error/0`) until the file is fixed; you never are, and other teams are not affected. The names are the words of the frontmatter (the whole file when the block is not closed) that are agents, leaving out `name`, `description`, `workflows` and `rules`; they are read line by line, so a file that is not valid YAML still names them. When no name can be read (the file cannot be opened, or names nobody), it holds every agent of the same project (core, or that plugin) that is in no team that loads. A plugin's team names only its own agents.

**No read tool and no search returns a saved token.** `secret_path/1` (invariant) denies:

- a read of the token folder, anything in it, or a `*.token` file, by its path or through a symlink (`read_real/1`);
- a `Grep` or `Glob` that would reach them (`tokens_below/2`, `search_glob/1`);
- a Bash command that names them, and a `git grep` or `git diff` with `--no-index` or `--no-exclude-standard`.

**A search at the repo root stays allowed.** A `Grep` with no glob skips what the ignore rules leave out, and `data/` is ignored, so it does not read the tokens. A glob brings ignored files back, so a glob that could match a token file is denied; `*.ts`, `**/*.{ts,tsx}` and `docs/**` cannot. In a repo that does not ignore `data/`, a `Grep` from a folder that holds the tokens is denied. `Glob` lists only names, and is denied when its pattern names `externals`.

**A mockup page is an `.html` file under the agent's own `runs/`**: `file://<working folder>/runs/…`, with no query, fragment, `..`, `%`, backslash or control character.

**`curl` takes a short list of flags**: `-f`, `-s`, `-S`, `-L`, `-I`, `-O` and their long forms (`--fail`, `--silent`, `--show-error`, `--location`, `--head`, `--remote-name`), `-o` or `--output` to a file inside the worktree with no `#`, `-m` or `--max-time` and `--retry` with a number, and `http(s)` URLs or hosts with no scheme. Every other word is denied (`curl_download_only`).

## Consequences

- One typo in a team file stops its members until it is fixed. A misspelled member name is not an agent's name, so it holds nobody; `pnpm cli teams` shows the file's error.
- At a folder that holds the tokens, a `Grep` glob that ends in a wildcard and does not start in another named folder, such as `**/*` or `*.test.*`, is denied: search that folder by its path instead.
- A program an agent may run (an interpreter, a recursive search from Bash) can still read the token files. Moving them outside the repo is the stronger fix ([0094](0094-claude-push-deny-and-token-reads.md)).
- A mockup cannot use `?` or `#` to show a state.
- **Known limit on mockup pages:** the gate judges the URL that is opened, not what the page loads. A mockup can embed another local file (an `<iframe>`), and `browser_evaluate` carries no URL to judge. The real fix is to serve mockups over `http://localhost` and drop `file_urls` from the browser capability.
- `curl` flags such as `-H`, `-A`, `-k`, `--compressed`, `--create-dirs` and `--max-time=30` are denied; a new one needs a line in `agents/builder/rules/files.pl`.

# The skill store

The database keeps every core skill as versions that never change. One place for all skills, so that later an agent can use any of them and an edit needs no pull request. Why: [ADR 0224](../decisions/0224-one-store-of-skills.md). The plan: [plan/skill-store](../plan/skill-store/README.md).

## What is true today

- **Agents still load their skills from the folders** (`agents/<id>/skills/`, `shared/skills/`). Editing a skill in the store changes nothing an agent does until the next epic (S2). To change what an agent does, edit the file.
- **The store fills at a server start** (`serve` or `run`), **or with `pnpm cli skills sync`.** No other command fills it.
- **No agent, and no page, can change a skill yet.** Only you can, with the CLI.
- **No skill has tags yet.**
- You can list, read, add, change, publish, roll back, archive, tag and export skills.
- Plugin skills are not in the store.

Not built yet: agents loading from the store and a record of the versions a turn used (S2), agents asking for changes (S4), a Skills tab (S5), moving the seed files to `skills/` (S3) and plugin skills (S7).

## Commands

Every command takes `--db <file>` (default `data/agents.db`) and `--json`. Use the database your server uses. To try things out, give a file of its own: `--db data/scratch.db`.

```sh
# Bring the skill files of the repo into the store
pnpm cli skills sync

# List skills: name, scope, published version, waiting drafts, tags, description
pnpm cli skills list
pnpm cli skills list --agent builder
pnpm cli skills list --drafts      # only those with a draft waiting
pnpm cli skills list --all         # archived ones too, with their status
# also: --scope <s>, --tag <t>

# One skill: its published version and SKILL.md, or one of its files
pnpm cli skills show vitest
pnpm cli skills show vitest@1
pnpm cli skills show shared:architecture-fit --file SKILL.md

# Every version: state, what it was based on, who, when and why
pnpm cli skills versions vitest

# A new skill from a folder; SKILL.md gives the name
# (on a store that does not hold it yet, here a scratch one)
pnpm cli skills add agents/builder/skills/vitest --tags testing --db data/scratch.db

# The next version from a folder
pnpm cli skills export vitest --to /tmp/skills
# ... edit /tmp/skills/vitest/SKILL.md ...
pnpm cli skills change vitest /tmp/skills/vitest --why "Name the --run flag"
# ... edit it again, then store it without publishing ...
pnpm cli skills change vitest /tmp/skills/vitest --why "Try shorter steps" --draft

# Publish a draft, or an older version to roll back
pnpm cli skills publish vitest@1
# Reject a draft
pnpm cli skills reject vitest@3

# Take a skill out of use, and bring it back
pnpm cli skills archive vitest     # refused: builder lists it
pnpm cli skills restore vitest

# Replace the tags
pnpm cli skills tag vitest testing

# Write published global skills back as folders
pnpm cli skills export --to /tmp/skills
pnpm cli skills export vitest --to agents/builder/skills --force
```

What some of them print:

| Command | Prints |
| --- | --- |
| `sync` | one line per change, such as `created vitest version 1`, or `up to date`. A problem is a `problem:` line and exit 1 |
| `change` | the files that differ (`changed SKILL.md`), then `vitest version 2 stored and published` or `stored as a draft` |
| `publish`, `reject` | `published vitest version 1` |
| `tag` | `vitest tags: testing` |
| `export` | `exported vitest version 2 to /tmp/skills/vitest` |

`<ref>` in `show` and `versions` is a name, `shared:<name>`, `name@<version>` or the skill's id. `publish`, `reject`, `change`, `archive`, `restore`, `tag` and `export` take the name; add `--scope <s>` if two scopes hold it.

## Versions, drafts, publishing and rollback

- A **version** is a full copy of a skill: `SKILL.md`, the other files, who made it, when and why. It is never changed or deleted. Versions are numbered 1, 2, 3.
- A skill has one **published** version. That is the one the store treats as current.
- A **draft** is a version that was never published or rejected. It waits.
- `add` and `change` publish at once. With `--draft` they only store.
- **`change` takes the whole folder** as the next version. A file you leave out is removed.
- `change` builds on the latest version, or on `--base <n>`. If a newer version exists than your base, it is refused, so that you do not write over work you have not seen.
- **Publish** moves the pointer to a version. Publishing an older one is a **rollback**. The newer versions stay, and do not become drafts again.
- **Reject** closes a draft. A rejected version cannot be published.

## What a start does with the skill files

The skill files of the repo are the **seed**. A server start reads them from:

1. `skills/<name>/` (this folder does not exist yet; a name here wins over the others)
2. `shared/skills/<name>/`
3. `agents/*/skills/<name>/`

Equal copies of one name count as one. Copies that differ are reported and that name is skipped. Links are not followed.

Then, for each skill, the first row that fits applies:

| What the store has | What the start does |
| --- | --- |
| No such skill | Adds it and publishes version 1 |
| It has seen this file text before | Nothing, also when you edited the skill in the store since |
| The published version is already this text (you exported your edit) | Only notes that it has seen it |
| The published version is the latest one, came from a file, and nothing was done to the skill since: not archived, no draft waiting | Publishes the new text as the next version |
| Anything else: you edited it, rolled it back or archived it, or a draft waits | Stores the new text as a **draft**. What is published stays |

So **an edit you made in the store is never overwritten**. The new file text arrives as a draft beside it. A start publishes a new file text only over a version that came from a file; otherwise it is a draft. Read the draft with `pnpm cli skills show <name>@<n>`, then `publish` or `reject` it. A rejected draft is not made again for the same text.

More:

- A seed that is removed changes nothing in the store.
- A seed that fails a check is reported and skipped. The others come in, and the server starts.
- The start logs `seed skills: …` only when something changed or went wrong. `pnpm cli skills sync` does the same work and prints each change.
- `skills/tags.json` (`{ "<name>": ["testing"] }`) is optional and does not exist yet. It sets tags only on a skill that has none.

### Exporting an edit back to the files

`export` writes published `global` skills as `<dir>/<name>/`. A folder that holds other files is refused; `--force` replaces the whole folder. Read the diff before you commit it: this repo is public.

Export a skill back over its own seed folder (`agents/<id>/skills` or `shared/skills`). Do not export into `skills/` of this repo: a folder there hides the seed of the same name. A skill with equal copies in several agents must be exported to all of them, or the next start reports that they differ.

## Scopes and tags

**Scope says who may use a skill**: `global`, `plugin:<id>` or `project:<path>`. The seed is all `global`. `add --scope` sets another; no agent can use a store skill yet, whatever its scope. A global skill and a project skill may not share a name.

**Tags say what a skill is about.** They only help to find it, and grant nothing. The list is fixed: `testing`, `ui`, `review`, `evals`, `ml`, `planning`, `research`, `ops`, `onboarding`, `architecture`, `writing`.

## What a write refuses

Every write (`add`, `change`, `sync`) is checked, and all problems come back at once. Nothing is stored. The reason: a skill's text is read by agents as instructions, and later many of them will read it from here.

| Refused | Why |
| --- | --- |
| A name that is not lowercase letters, digits and single hyphens (at most 64), or not the `name` in `SKILL.md` | The name is how a skill is listed |
| No `SKILL.md`, no body in it, or over 64 KB | It would load as nothing, or cost too much context |
| A description that is empty or over 1,024 characters | Agents choose a skill by it |
| A frontmatter key other than `name`, `description`, `license`, `compatibility`, `metadata`, `version`, `argument-hint`, `user-invocable` | `allowed-tools`, `hooks`, `model`, `context` and `agent` change what runs |
| Shell that runs when the skill loads (`` !`command` `` or a ```` ```! ```` block) | It would run before the gate sees a tool call |
| A carriage return with no line feed after it in `SKILL.md` | Another parser could read a key that was not checked |
| Over 80 files, 200 KB a file or 1 MB together | Size limits of the store |
| A path with `..`, a hidden part or a backslash, an absolute path, or two paths that differ only in case | A file must stay in its skill's folder |
| A link, a file that is not UTF-8 text, or a NUL byte | Only text is kept |
| A secret in a file or path, such as a known key or token format or a private key | Secrets do not belong in a skill |

Also refused: a name already taken in the scope; a `change` that changes nothing; a `change` on an old base; and `archive` while an agent lists the skill, or while an agent's definition does not load.

Two things only warn: a `SKILL.md` over 500 lines, and a description close to another skill's.

## Read routes

The server answers, with the same token as its other routes. Nothing writes over HTTP, and the page does not read these yet.

| Route | Answers |
| --- | --- |
| `GET /api/skills?scope=&tag=&agent=&drafts=&all=` | Each skill with its description, how many drafts wait, `used_by` and who changed it last. `drafts` and `all` are `true` or `false` |
| `GET /api/skills/:id` | The skill, its versions without file texts, the draft numbers, the decisions and `used_by` |
| `GET /api/skills/:id/versions/:version` | One version with the text of each file |

The response types are in `src/contract/skills.ts`.

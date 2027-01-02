# S1: the store

Design: [README.md](README.md). Decision: [ADR 0224](../../decisions/0224-one-store-of-skills.md). Written by the architect from the code at `c3ecff5b` and checked by the orchestrating session.

The types and the name grammar are in [epics.md](epics.md), under "Contracts between epics".


## Goal

The database holds every core skill as versions that never change. The human can list, read, add, change, publish, roll back, archive, tag and export them with `pnpm cli skills`. No agent's behaviour changes.

## Non-goals

- Loading from the store, locks, the folder cache and the catalogue port (S2).
- Agent tools, approvals and write routes (S4). Any page (S5).
- Moving or editing a skill file (S3). Plugin skills (S7).

## Design

A feature `skills` in `src/features/skills/`, in the same layout as the shape store. Choices that differ from it:

- **One text per row, found by its hash.** `impeccable` is about 500 KB, above the 400 KB item limit. A version row holds a list of paths and hashes, and the texts are shared between versions. An edit of one file then stores one new text.
- **Writes are whole steps.** Each repository write takes the skill as read and the skill as it should be, and refuses on a different `rev`. This fits a conditional write in DynamoDB, and the infrastructure rule that "ports are whole steps".
- **The repository stays synchronous**, as `docs/standards/patterns.md` requires today. Infrastructure epic E5 converts it with the others.

### Domain: `src/features/skills/domain/`

| File | Holds |
|---|---|
| `model/skill.ts` | `Skill`: create, next version, decide, archive, restore, tag |
| `model/skill-version.ts` | `SkillVersion`, `SkillFile`, `SkillAuthor`, `SkillDecision`, `isDraft` |
| `model/skill-scope.ts` | The scope and its check |
| `model/skill-tag.ts` | `SKILL_TAGS`: `testing`, `ui`, `review`, `evals`, `ml`, `planning`, `research`, `ops`, `onboarding`, `architecture`, `writing` |
| `model/skill-summary.ts` | `SkillSummary` (the skill, the description of its published version, and how many drafts wait), `SkillVersionSummary` (a version without texts: paths, sizes and hashes), `SkillFilter` (scope, tag, status, waiting drafts). From slice 1b |
| `model/skill-ref.ts` | Reads the grammar above |
| `model/skill-check.ts` | The checks |
| `model/skill-similarity.ts` | Likeness of two descriptions |
| `model/seed-rule.ts` | `seedStep(...)`, the seed table below |
| `errors/` | `skill-refused`, `skill-not-found`, `skill-name-taken`, `skill-conflict`, `skill-in-use` |

Hashing and YAML are not domain work. They go behind `SkillContentGateway.read(files)`, which returns the frontmatter, the description and the hashes, or problems.

### Tables

One feature migration, **35**, in `src/features/skills/adapters/out/sqlite/migration.ts`.

| Table | Columns |
|---|---|
| `skills` | `id` PK, `name`, `scope`, `tags` (JSON), `status`, `latest_version`, `published_version` null, `seed_hash` null, `rev`; unique (`scope`, `name`), archived ones included |
| `skill_versions` | PK (`skill_id`, `version`), `description`, `files` (JSON: path, sha256, bytes), `content_hash`, `based_on`, `by_kind`, `by_id`, `by_task`, `why`, `tainted`, `made_at` |
| `skill_texts` | `sha256` PK, `text` |
| `skill_decisions` | PK (`skill_id`, `seq`), `version`, `kind`, `by_kind`, `by_id`, `by_task`, `made_at` |
| `skill_store_state` | `id` = 1, `revision` |

Triggers as in the shapes migration:
- No delete on any of them.
- No update or replace on versions, texts and decisions.

### Ports

Out ports:

```ts
interface SkillRepository {
  add(skill: Skill, first: SkillVersion, decision?: SkillDecision): void;
  addVersion(read: Skill, next: Skill, version: SkillVersion, decision?: SkillDecision): void;
  save(read: Skill, next: Skill, decision?: SkillDecision): void;
  get(id: string): Skill | null;
  findByName(name: string): readonly Skill[];
  version(id: string, version: number): SkillVersion | null;
  versions(id: string): readonly SkillVersionSummary[];   // without texts
  decisions(id: string): readonly SkillDecision[];
  list(filter?: SkillFilter): readonly SkillSummary[];
  revision(): number;
}
```

- `SkillContentGateway`: above.
- `SkillFolderGateway`: `read(dir)` and `write(dir, files)`, for the CLI.
- `SeedSkillReader`: `all()`.
- `SkillUserReader`: which agents list a skill, from the agent listings, which also name the agents that do not load.

### Use cases

| Use case | Does |
|---|---|
| `create-skill` | Checks and stores version 1, published, or a draft when asked |
| `change-skill` | Checks and stores the next version. Needs `why` and the version it is based on; an old base is a conflict |
| `decide-skill-version` | Publishes any version that was not rejected, or rejects a draft |
| `archive-skill` | Archives or restores; refused while an agent lists it, and the answer names the agents. Also refused while an agent's definition does not load, since that agent may list it |
| `tag-skill` | Replaces the tags |
| `sync-seed-skills` | The seed rule |
| `get-skill` | One skill by reference: a version with its texts, all versions, decisions, users |
| `list-skills` | Summaries, filtered by scope, tag, agent, status or waiting drafts |

In S1 only the human and the seed write. A change with the same content hash as the latest version is refused as "nothing changed". The use case does this, not the domain: after a rollback the seed may rightly store the latest text again.

### Checks on a write

One pass returns every problem, each `{ at, problem, level }`. An `error` refuses the write; a `warning` is shown and stored nowhere.

| Check | Level |
|---|---|
| Name: lowercase letters, digits, single hyphens, at most 64, equal to `name` in `SKILL.md` | error |
| Scope is well formed; no clash between a global and a project name | error |
| Description: 1 to 1,024 characters | error |
| `SKILL.md` exists, has a body, and is at most 64 KB | error |
| `SKILL.md` over 500 lines | warning |
| At most 80 files, 200 KB each, 1 MB together | error |
| Paths are relative, without `..`, hidden parts, or two that differ only in case | error |
| Text only: valid UTF-8, no NUL | error |
| Frontmatter keys other than `name`, `description`, `license`, `compatibility`, `metadata`, `version`, `argument-hint`, `user-invocable` | error. The last three are in `impeccable` today and change nothing that runs. `allowed-tools`, `hooks`, `model`, `context` and `agent` do, so they stay refused |
| Shell that runs when the skill loads (`` !`command` `` or a ```` ```! ```` block) | error |
| A carriage return in `SKILL.md` with no line feed after it, which another YAML parser may read as a new line | error |
| A secret in any file or path | error |
| Description close to another active skill's (shared words at least 0.6 of all words) | warning |

- For secrets, export `secretIn(texts): string | null` from `src/core/worktree/domain/model/push-scan.ts`, over its existing list. Do not copy the patterns.
- The 80-file limit keeps a write under DynamoDB's 100 items.

### Seed

The roots are found from the project's definitions folder, not the working directory:
1. `skills/<name>/`
2. `shared/skills/<name>/`
3. `agents/*/skills/<name>/`

- A name in root 1 wins.
- Equal copies count as one. Copies that differ are a problem, and that name is skipped.
- Links are not followed.
- `skills/tags.json` is optional and sets tags only on a skill that has none. Its form is `{ "<name>": ["testing"] }`.

`seedStep`, where H is the file's hash. The first row that fits applies:

| State in the store | Step |
|---|---|
| No such skill | Create it, publish version 1, `seedHash` = H |
| `seedHash` is H | Nothing, also when the store was edited since |
| The published version's hash is H | Only set `seedHash` = H (the edit was exported) |
| Active, no drafts, and published = latest, **written by the seed**, with the hash `seedHash` (never edited) | New version, published, `seedHash` = H |
| Anything else: edited, rolled back, archived, or a draft waits | New version **as a draft**, `seedHash` = H |

- **Written by the seed** matters after `mark`: an exported edit has the hash `seedHash` too, and a start from a folder without that export would publish over it. A later seed for such a skill comes in as a draft.
- Setting `seedHash` with the draft stops the next start from making the same draft again.
- A seed that is gone changes nothing.
- A broken seed is reported and skipped.
- `sync-seed-skills` writes by itself with `checkedWrite`, since the commands carry no `seedHash`.
- The sync runs in `onStart`, never stops the start, and logs only changes and problems, as `sync-defaults.ts` does.
- Measured on this repo's folders: 1.4 s for the first sync, 0.09 s for the next ones.
- A skill whose tags were all removed gets the seed's tags back at the next sync.

### CLI

```
skills list [--scope <s>] [--tag <t>] [--agent <id>] [--drafts] [--all] [--json]
skills show <ref> [--file <path>] [--json]
skills versions <ref> [--json]
skills add <folder> [--scope <s>] [--tags a,b] [--draft]
skills change <name> <folder> --why <text> [--base <n>] [--scope <s>] [--draft]
skills publish|reject <name>@<n>      publish an older one to roll back
skills archive|restore <name>
skills tag <name> <tags>
skills export [<name>] --to <dir>
skills sync
```

- `add` takes the name from `SKILL.md`. `--base` is the latest version when left out.
- `export` writes only published `global` skills. It refuses to overwrite a folder whose text differs unless `--force` is given.
- `--to` is required until S3, because a folder in `skills/` would hide the real seed in `agents/`.

### Read routes

- `GET /api/skills?scope=&tag=&agent=&drafts=&all=`: summaries with `used_by`.
- `GET /api/skills/:id`: the skill, its versions without texts, decisions and users.
- `GET /api/skills/:id/versions/:version`: one version with its files.

Errors go through `error.mapper.ts`. Response types go in `src/contract/skills.ts`.

## Changes to existing files

| File | Change |
|---|---|
| `src/main/feature-list.ts`, `src/main/features.ts` | Register and build the feature |
| `src/core/shared/db-tables.ts` | The five tables |
| `src/core/worktree/domain/model/push-scan.ts` | Export `secretIn` |
| Tests that expect schema 32 | The new number: `schema-v19`, `schema-v31`, `store`, `tasks-store`, `features/evals/{migration-v21,schema}`, `features/feedback-migration-v26`, `core/workflows/sqlite-{run,shape}.repository` |
| `test/features/registry.test.ts`, `test/db-route.test.ts` | The feature and its tables |
| `test/features/store-golden.json`, `test/contract/{http-get,cli-output}.json` | Record again; only the new tables and usage lines may differ |
| `docs/guides/skills.md`, `docs/architecture.md`, `CLAUDE.md` | What exists and what does not yet |

## Slices

| | What | After |
|---|---|---|
| 1a | Reference, checks, likeness, `secretIn` (`skill-ref`, `skill-check`, `skill-similarity`). Takes files and other skills as plain shapes, and imports nothing from 1c | |
| 1b | Migration, `skill.repository.ts`, SQLite repository, the in-memory fake, `index.ts`, `feature-list.ts`, tables and goldens | 1c |
| 1c | Scope, tags, `Skill`, `SkillVersion`, decisions, seed rule, all error files | |
| 1d | Content gateway: frontmatter and hashes (`adapters/out/json`); a path that is both a file and a folder is an error | 1a, 1c |
| 1d2 | Folder gateway and seed reader (`adapters/out/fs`); bytes that are not UTF-8 are a problem | 1d |
| 1e | `create-skill` and `change-skill` and their ports | 1a, 1b, 1d |
| 1e2 | `decide-skill-version`, `archive-skill`, `tag-skill` and their ports | 1e, 1g |
| 1f | `sync-seed-skills` and its port | 1d2, 1e |
| 1f2 | `skill.module.ts`, `features.ts`, `index.ts`, start hook, empty CLI and route lists | 1f, 1e2, 1g |
| 1g | `get-skill`, `list-skills`, `SkillUserReader` | 1b |
| 1h | CLI and its golden | 1f2 |
| 1i | Routes, `src/contract/skills.ts` and their golden | 1f2 |
| 1j | Guide and docs | 1h, 1i |

These run together: 1a with 1c; 1b with 1d; 1e with 1g; 1h with 1i. 1c owns all error files and shared types. 1f2 is the only slice after 1b that edits `index.ts`.

## Tests to write first

Copy the style of the named neighbour in `test/core/workflows/`.

**`test/core/skills/skill.test.ts`** (`shape.test.ts`)
- Given versions 1 to 3 with 3 published, when 2 is published, then the pointer is 2 and 3 is not a draft.
- Given a rejected version, when it is published, then it is refused.
- Given an archived skill, when a version is added, then it stays archived.

**`test/core/skills/skill-check.test.ts`** (`graph-check.test.ts`)
- Given a draft with a bad name, a `../x` path and a fake token, when checked, then all three problems come back and the token is not quoted.
- Given `allowed-tools` or `hooks` in the frontmatter, when checked, then it is refused; given `version` or `user-invocable`, then it passes.
- Given `` !`date` `` in the body, when checked, then it is refused; given `!document.x` in a JavaScript sample, then it passes.
- Given a description nearly equal to another skill's, when checked, then it is a warning.

**`test/core/skills/seed-rule.test.ts`**
- One test per row of the seed table.
- Given an edited skill and a changed seed, when the rule runs twice, then there is one draft and the published version is the edit.

**`test/core/skills/skill.repository.test.ts`** (`shape.repository.test.ts`), run over both the fake and SQLite
- Given two writers that read the same `rev`, when both write, then the second gets `SkillConflictError` and nothing of it is stored.
- Given a skill of 55 files, when one file changes, then one text is added and both versions read back exactly.
- Given any write, when it commits, then `revision()` is higher; when it fails, then it is unchanged.

**`test/core/skills/sqlite-skill.repository.test.ts`** (`sqlite-shape.repository.test.ts`)
- Given stored rows, when a delete, update or replace is tried on a version, text or decision, then the database refuses.
- Given a database at version 32, when it is opened, then the tables exist and old rows are unchanged.

**`test/core/skills/skill-content.test.ts`**
- Given the same files in another order, when hashed, then the hash is the same; when one byte or path changes, then it differs.
- Given a fixed sample, when hashed, then it equals a hash written in the test.

**`test/core/skills/{create,change,decide,archive,tag,get,list}-skill*.test.ts`**, one file per use case
- Given a change based on version 1 while 2 exists, when stored, then it is a conflict that names version 2.
- Given a skill that `builder` lists, when archived, then it is refused and names `builder`.
- Given `name@2` where 2 is a draft, when the human reads it, then it is shown as a draft.

**`test/core/skills/sync-seed-skills.test.ts`**
- Given this repo's real folders and an empty store, when synced, then every distinct name is published (60 on 2027-01-02), there is one `web-design-guidelines`, and no problem is reported. Work the count out from the folders.
- Given that store, when synced again, then nothing changes, the revision included.
- Given two different texts for one name, when synced, then that name is reported and the others are stored.

**`test/features/skills-cli.test.ts`, `test/features/skills-routes.test.ts`** (`workflow-shapes-*.test.ts`)
- Given a skill exported to a folder, when it is given back unchanged to `change`, then the answer is that nothing changed.
- Given an unknown id, when it is fetched, then the answer is 404 with the error's text.

**`test/core/skills/no-behaviour-change.test.ts`**
- Given a store where `vitest` was edited, when agent specs are loaded, then `builder`'s skills equal those loaded with an empty store.

Run with `pnpm test test/core/skills test/features/skills-cli.test.ts test/features/skills-routes.test.ts`.

## Done when

- `pnpm check` passes. Exit 75 means the tests did not run, not that they passed.
- `test/rules-golden.json`, `test/features/definitions-golden.json` and `test/prolog-facts.test.ts` are **unchanged**.
- `git diff` shows nothing under `agents/`, `shared/`, `rules/`, `src/adapters/out/{claude,definitions,swipl}/`.
- `pnpm sandbox` on an empty database, then `pnpm cli skills list` on that database, shows every skill. A second start logs no skill changes.

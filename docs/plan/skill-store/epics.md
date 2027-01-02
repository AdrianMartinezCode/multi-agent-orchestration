# Skill store: epics and contracts

Design: [README.md](README.md). Decision: [ADR 0224](../../decisions/0224-one-store-of-skills.md). Written by the architect from the code at `c3ecff5b` and checked by the orchestrating session.

## The cut

Right in outline, with four changes:
- S1 seeds from today's folders, so S2, S4 and S5 no longer wait for S3.
- S5 is split into reading and acting.
- Plugin skills become their own epic, S7.
- The gate's refusal to write skill folders moves from S4 to after S3. Until then those folders are the seed, and W7 edits them.

| # | Goal | Needs | Before W7 is on main? |
|---|---|---|---|
| S1 | Store, checks, seed, CLI, read routes | nothing | Yes |
| S2 | Core agents load skills from the store; versions fixed per task and recorded per turn | S1 | Yes, but 2c collides (below) |
| S4 | Agents and sessions ask for changes; `skill-editor`; approvals | S2 | Yes, except 4e |
| S5a | Skills tab, read only | S1 | Yes, once navigation is agreed with the workflow page |
| S5b | Edit, publish, roll back and archive on the page | S4, S5a | Yes |
| S3 | Move the skills to `skills/`, tags, remove the copies and the fallback | S2, **W7** | **No** |
| S7 | Plugin skills in the store, read only | S2, **W7c** | **No** |
| S6 | Proof and guides | S3, S4, S5b | No |

**Order:** S1, S2, then S4 and S5a together, S5b, S3 once W7 lands, S7, S6.

**Collisions with W7**

| Ours | Files | W7 slice |
|---|---|---|
| 2c | `src/adapters/out/definitions/{fs-agent-folder.reader,spec-cache}.ts`, `src/main/deps.ts` | 7e, 7f: `workflowFields` and the `workflows` tree are in the same files |
| S3 | `agents/*/agent.md`, `agents/*/skills/**` | 7e rewrites these texts |
| S7 | `src/features/plugins/` loader, `domain/model/format.ts` | 7c |
| 1b, 1f | `src/main/{features,feature-list}.ts`, `src/core/shared/db-tables.ts`, goldens | any branch that adds a table; small merges |

### Slices of the later epics

Each is one builder task. S1's slices are in [s1-store.md](s1-store.md).

**S2 Loading.** The exact slices and the corrected contracts are in [s2-loading.md](s2-loading.md), which wins over this file.

| | What | Files | After |
|---|---|---|---|
| 2a | Skill folder cache: write by hash, reuse, sweep | `src/features/skills/adapters/out/fs/` | S1 |
| 2b | Catalogue port and its SQLite reader; `name@version` | `src/core/agent/ports/out/`, `src/features/skills/adapters/out/core/` | S1 |
| 2c | `loadSkills` reads the catalogue, falling back to the agent's folder; cache signature; wiring | `definitions/*`, `src/main/deps.ts` | 2b |
| 2d | Locks and versions per turn: tables and use cases | `src/features/skills/` | 2b |
| 2e | The SDK runner takes the lock and passes the folders | `src/adapters/out/claude/{sdk-options,skill-plugins,claude-sdk.runner}.ts` | 2a, 2c, 2d |
| 2f | Trial with a real resumed session; fix what it shows | | 2e |

2a and 2b run together, then 2c and 2d.

**S4 Changes**

| | What | After |
|---|---|---|
| 4a | The publish rule (`publish` or `ask`, with a reason) and the request record | S2 |
| 4b | `request_skill_change` and `propose_skill_version` on agentbus | 4a |
| 4c | The write tool, its gate rule and fact, and `agents/skill-editor/` | 4a |
| 4d | The human's question with diff and users; write routes | 4a |
| 4e | The gate denies agents a write below `skills/`; a test fails on `agents/*/skills/` | **S3** |

**S3 Move**

| | What | After |
|---|---|---|
| 3a | `git mv` all folders to `skills/`, keep one `web-design-guidelines`, add `skills/tags.json` | W7 |
| 3b | `agent.md` lists, with `shared:<name>` still accepted; tests and goldens | 3a |
| 3c | Remove the folder fallback and the old seed roots | 3b |

**S5a:** list, then detail with diff, both through `team:ui`. **S5b:** the actions.

**S7:** copy on plugin load, then load from the store. Plugin agents keep `claudeSkillPlugins` (`skill-plugins.ts:99`) until then.

**S6:** one change from a desktop session, one from `builder`, an eval before and after, guides.

## Contracts between epics

### Version and files

```ts
type SkillScope = "global" | `plugin:${string}` | `project:${string}`;
type SkillFile = { readonly path: string; readonly text: string };
type SkillAuthor = {
  readonly kind: "seed" | "human" | "agent" | "external" | "plugin";
  readonly id: string;
  readonly task: string | null;
};

type SkillVersion = {
  readonly skillId: string;
  readonly version: number;            // 1, 2, 3 …
  readonly description: string;        // read from SKILL.md, never given apart
  readonly files: readonly SkillFile[]; // sorted by path; SKILL.md is one of them
  readonly contentHash: string;
  readonly basedOn: number | null;
  readonly by: SkillAuthor;
  readonly why: string;
  readonly tainted: boolean;
  readonly at: string;
};
```

`SKILL.md` is stored exactly as written, not as separate fields. Rebuilding frontmatter would change bytes, and then S3's move would create 58 false versions.

### Published pointer and drafts

```ts
type Skill = {
  readonly id: string;
  readonly name: string;
  readonly scope: SkillScope;
  readonly tags: readonly SkillTag[];
  readonly status: "active" | "archived";
  readonly latestVersion: number;
  readonly publishedVersion: number | null;
  readonly seedHash: string | null;    // the last seed text the store has seen
  readonly rev: number;                // +1 on each write, for conflicts
};
type SkillDecision = {
  readonly skillId: string;
  readonly seq: number;
  readonly version: number;
  readonly kind: "published" | "rejected";
  readonly by: SkillAuthor;
  readonly at: string;
};
```

- Decisions are only ever added. **A draft is a version with no decision.** After a rollback, newer versions are not drafts.
- A rollback is a new `published` decision on an older version.

### Resolving a name

Grammar: `[shared:][<plugin>.]<name>[@<version>]`.

| Listed | Means |
|---|---|
| `name`, `shared:name` | the published version of the active `global` skill |
| `name@3` | version 3, if it was ever published; a draft or rejected one is refused |
| `shared:<plugin>.<name>` | scope `plugin:<id>`, only for that plugin's agents (S7) |

- A project skill may not take a global name, and the reverse. Nothing shadows anything.
- A skill that an agent lists cannot be archived.

### Content hash

- `contentHash` is the SHA-256 (hex) of `"skill-v1\n"`, then `<path>\0<sha256 of the UTF-8 text>\n` for each file, sorted by path in code unit order.
- `setHash` is the SHA-256 of `"set-v1\n"`, then `<plugin folder>\0<name>\0<contentHash>\n` for each skill, sorted.

### Folder on disk

`data/skill-cache/<setHash>/<plugin folder>/skills/<name>/…`

- `<plugin folder>` is today's name: the agent's id, or `shared`. So `qualifiedSkill`, the prompts, the `own_skill/2` facts and the goldens stay as they are.
- One run may load two plugin folders under one hash, not one as the design says.
- The port is `SkillFolderGateway.ensure(set): Promise<readonly string[]>`. It writes to a temporary sibling and renames. If another run got there first, that one is used.
- The sweep keeps every hash named by a lock of an open task.

### The port the loader reads through

It lives in `src/core/agent/ports/out/skill-catalogue.reader.ts`, because core may not name a feature. The feature implements it and `main` connects it.

```ts
type CatalogueSkill = {
  readonly skillId: string; readonly name: string;
  readonly version: number; readonly description: string;
  readonly contentHash: string;
};
interface SkillCatalogueReader {
  revision(): string;
  resolve(ref: string, plugin?: string): CatalogueSkill | { readonly problem: string };
}
```

**Can synchronous loading use it? Yes, with this port only.** It carries names, descriptions and hashes, never texts.
- SQLite answers directly.
- DynamoDB cannot answer synchronously. Its adapter keeps the published catalogue in memory, waits for the first load before the server takes turns, and refreshes when the revision changes. An edit may then take a few seconds to show.
- Texts are read only by the asynchronous `ensure`.

### How the spec cache notices an edit

- Every write adds 1 to one stored number. `specsSignature` (`spec-cache.ts:67`) adds `skills:<revision>`.
- The revision is exact, so it does not count towards `newest` and the 2-second rule.
- It must be read before the specs, as the files are now.
- `FsAgentRepository` (`fs-agent.repository.ts:47`) has no cache and needs only the catalogue.

### How a task keeps its versions

```ts
type SkillLock = {
  readonly thread: string; readonly agent: string;   // the key
  readonly skills: readonly (CatalogueSkill & { readonly listed: string })[];
  readonly setHash: string; readonly at: string;
};
```

- The key is thread and agent, as for Claude sessions (`claude-sdk.runner.ts:137`).
- The first turn of a task thread writes the lock. Later turns use it, including a resume after a timeout, a stall or a restart. `ensure` rebuilds a swept folder.
- The lock also supplies the descriptions in the prompt. Otherwise an edit changes the prompt hash, and the runner resends the system prompt (`claude-sdk.runner.ts:201`).
- A skill added to `agent.md` while a task runs applies to the next task. One removed from it is denied at once, because the gate reads the current spec.
- Threads that are not tasks never end, so they get no lock and use the published versions each turn.
- Each turn records `(message_id, agent, skill_id, version)`. Whether a skill was really loaded comes from the stored `Skill` tool steps.

## Findings on the first design

The README is corrected for the first group. The rest is for the epic named.

**Was wrong**
1. **Hash as the plugin folder** (README line 38). See finding 1. Fixed by using the hash as the parent folder.
2. **"S1 touches no file that other work is changing"** (README line 96). It touches `features.ts`, `feature-list.ts`, `db-tables.ts`, three goldens and about nine tests that expect schema 32.
3. **The seed needs S3, but S2 needs the seed** (README lines 40 and 91). Fixed by reading today's folders.
4. **`project:` scope cannot be enforced in `agent.md`.** Specs have no project at load time. S1 stores the scope, and a core agent that lists such a skill gets an error. Using them needs a separate step that adds skills when a turn starts.
5. **`request_skill_change` as an ordinary task.** It can hit depth 3 and the four-task limit. It should be a task of its own that the server starts, as evals do with `evals:*` callers. That breaks the link to the caller's tree, so the request must **carry the taint itself**, or a tainted thread could publish without asking.
6. **Checking named tools and commands as a hard rule** (README line 71). Skills describe other repos' commands, so it can only warn. I moved it to S4.

**Missing**
7. **Skills can run shell commands when they load**, before the gate sees a tool call. S1 refuses the syntax. S2 should also switch the feature off in Claude's settings, if the SDK offers that.
8. **An empty database breaks agents.** A missing skill makes the agent's spec fail (`skills.ts:64`). `onStart` is too late for S2, and CLI commands may run before any server has. S2 needs the folder fallback, and S3 must seed before the first spec is loaded.
9. **Plugin agents can hold different skills with the same name** (`skill-plugins.ts:5`), but the store has one name per scope. S7 must decide; I recommend storing an agent's own skill as `<agent>-<name>`.
10. **After S2, editing a skill file no longer applies on the next turn**, as `CLAUDE.md` line 10 promises. It applies at the next server start. Say so in the guide.
11. **Export writes into a public repo.** A skill edited during private work could name a private project. S1 exports only global skills and scans for secrets, but the human must read the diff.

**Choices I made that you may change**
- **Tags are a fixed list in code**, not kept in the store as README line 50 says. A new tag then needs a release, but there is no table or command for it.
- **Archived skills keep their name**, so a restore never clashes.
- **Only versions that were once published can be pinned** with `@`.

### Risks

- A real skill may fail a check. The seed test shows it. Correct the check if it is too strict; do not edit the skill in S1.
- About 1 MB of skill texts is added to the database and its backups.

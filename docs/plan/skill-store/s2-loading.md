# S2: loading from the store

Design: [README.md](README.md). Contracts: [epics.md](epics.md). Decision: [ADR 0224](../../decisions/0224-one-store-of-skills.md). Written by the architect from the code at `94b2ba2b`.

Nothing was run for this spec. Figures marked *measure* must be measured by the builder.

## Goal

- Core agents get their skills from the store, so a published edit applies to the next task without a release.
- A task keeps the versions it started with, and each turn records them.
- One flag returns everything to loading from folders.

## Non-goals

- Agent tools, approvals and write routes (S4), and any page (S5).
- Moving skill files or removing the folder fallback (S3).
- Plugin agents (S7). They load exactly as today, including core's `shared:<name>`.
- Native and Antigravity agents, which load no skills today.
- Starting an eval on an unpublished version (S6). S2 only makes it possible.

## Design

**Tier T2:** ADRs, `docs/standards/`, feature folders, goldens, and a registry for features. The feature code copies the workflow shapes feature. The optional runner setting copies `turnBlocks`.

### 1. Parts

| Part | Where | Why it is new |
|---|---|---|
| `SkillCatalogueReader` | `src/core/agent/ports/out/skill-catalogue.reader.ts` | Core and the definitions adapter may not name a feature |
| `TurnSkillsGateway` | `src/core/agent/ports/out/turn-skills.gateway.ts` | The runners need the lock and the folders, for the same reason |
| `SkillLockRepository` | `src/features/skills/ports/out/skill-lock.repository.ts` | Locks and turn records have another life than skills |
| `SkillCacheGateway` | `src/features/skills/ports/out/skill-cache.gateway.ts` | The name `SkillFolderGateway` is taken by S1 |

```ts
type CatalogueSkill = {
  readonly skillId: string; readonly name: string; readonly version: number;
  readonly description: string; readonly contentHash: string;
};
type CatalogueMiss = {
  readonly kind: "unavailable" | "absent" | "refused";
  readonly problem: string;
};
interface SkillCatalogueReader {
  revision(): string;                                  // never throws
  resolve(ref: string): CatalogueSkill | CatalogueMiss; // never throws
}

/** SkillDef gains one optional field. */
stored?: { skillId: string; version: number; contentHash: string };

type TurnSkills = { readonly skills: readonly SkillDef[]; readonly folders: readonly string[] };
interface TurnSkillsGateway {
  /** Null: load from the folders, as today. */
  prepare(turn: { messageId: string; thread: string; isTask: boolean; spec: AgentSpec }): Promise<TurnSkills | null>;
}

interface SkillLockRepository {
  find(thread: string, agent: string): SkillLock | null;
  /** The first writer wins; returns the lock that is stored. */
  add(lock: SkillLock): SkillLock;
  /** Replaces what an earlier attempt at this message recorded. */
  recordTurn(messageId: string, agent: string, skills: SkillLock["skills"], at: string): void;
  ofMessages(messageIds: readonly string[]): readonly TurnSkillUse[];
  setHashesOf(threads: readonly string[]): readonly string[];
}

interface SkillCacheGateway {
  /** The plugin folders of the set. `load` is called only when files must be written. */
  ensure(set: SkillSet, load: (s: CatalogueSkill) => readonly SkillFile[]): Promise<readonly string[]>;
  sweep(keep: ReadonlySet<string>, olderThanMs: number): Promise<number>;
}
```

`SkillSet` is `{ setHash, items: { folder, skill }[] }`. `folder` is the agent's id or `shared`.

### 2. How a spec gets its skills

`loadSkills` (`src/adapters/out/definitions/skills.ts:23`) gets an optional fourth argument, the catalogue. It is used only when there is no plugin scope.

For a core agent, every listed name is resolved first. Then one source serves the **whole agent**:

| Result | The agent loads from |
|---|---|
| All found | The store |
| Any `refused` | Nothing: `AgentConfigError` on `agent.md`, field `skills` |
| Any `absent` or `unavailable` | Its folders, by today's code. `@<n>` is removed from the name first |
| As above, `unavailable`, and a skill has no folder | Its folders, without that skill, with one warning |

- **Why the whole agent:** Claude names a plugin after its folder. Two folders both called `builder` cannot be loaded side by side, so one agent cannot mix sources.
- **`refused`** means a draft, a rejected version, a version that does not exist, an archived skill, or a project skill.
- **A skill that was never published is `absent`**, pinned or not. Otherwise a proposed draft would stop an agent that loads a skill file of the same name.
- **The version leaves the name.** `SkillDef.name` becomes `x` for `x@3`. Otherwise `qualifiedSkill` (`skill.ts:28`) would give `builder:x@3`, a name Claude does not know, in the prompt, the SDK options and the gate's facts.
- `checkSubagentSkills` (called at `fs-agent-folder.reader.ts:176`) must get the names without versions, or a subagent that lists `x` fails when the agent lists `x@3`.

`SnapshotSkillCatalogueReader` in `src/features/skills/adapters/out/core/`:
- It keeps one snapshot in memory. Each call reads `revision()`, and reads the snapshot again only when that number changed.
- The snapshot comes from one new method, `SkillRepository.published()`: every version that was ever published, without files, with its skill's name, scope, status and published version.
- When a read throws, it answers from the last good snapshot. Without one, `revision()` is `"unavailable"` and `resolve` gives `unavailable`. It warns once per change of state.

### 3. Order of start

**Server**
1. `SqliteDatabase` opens and migrates, so an old database has the empty tables.
2. `stackCore` builds the catalogue from `store.skills` before `entityDeps` (`stack-core.ts:69`).
3. `stackServices` and the HTTP server start. A spec read here finds an empty store and uses the folders.
4. `startBackground` calls each feature's `onStart`, and the skills feature runs the **seed sync**. It is synchronous.
5. `startStack` returns. Only then do `run` and `serve` start the dispatcher loop (`run.ts`), so **no turn runs before the seed sync**.

The sync therefore stays in `onStart`, and raises the revision, so the next spec load reads the store. If it fails, it logs and the old state stays in use. S3 must move it before step 3, when it removes the fallback.

**CLI command before any server**
- Opening the database creates the tables. The store is empty, every name is `absent`, and the agent loads from its folders.
- A CLI command never seeds by itself. Only `skills sync` does.

**A skill folder added while the server runs** is `absent` until `skills sync` or the next start. Until then that agent loads all its skills from folders.

### 4. The gate

- `specsSignature` (`spec-cache.ts:67`) gets an optional catalogue and adds the line `skills:<revision>` **before** it walks the files. It does not touch `newest`.
- **Cost:** one primary-key read of one row. The signature already calls `stat` on every file under `agents/`, `shared/`, the plugins and the memory folder. Measured on this repo: 0.018 ms against 7.8 ms, 0.2%.
- **An edit is seen:** each write raises the number in its own transaction, also from another process. A write between signature and load changes the next signature, so the specs are read again.
- **A failed read does not stop the gate:** `revision()` never throws, so cached specs stay in use. If it threw, `cachedSpecs` would reload all specs on every decision.
- **A failed read does not open the gate:** which skills an agent may use comes from `agent.md` alone. The store supplies descriptions and versions, and can only take a skill away.

### 5. The lock of a task

One migration, the number after S1's (S1 takes 34, since 33 goes to ADR 0227; so **35** for now), in `src/features/skills/adapters/out/sqlite/lock-migration.ts`. The number is set at merge.

| Table | Columns |
|---|---|
| `skill_locks` | PK (`thread`, `agent`), `skills` (JSON), `set_hash`, `made_at`. Triggers refuse update and delete |
| `turn_skills` | PK (`message_id`, `listed`), `agent`, `skill_id`, `version`, `made_at`; index (`skill_id`, `version`) |

The key uses `listed`, because one agent may list both `x` and `shared:x`, which are the same skill.

`prepare-turn-skills` is the use case behind `TurnSkillsGateway`. In order:

1. Read the lock of (thread, agent), if the thread is a task's.
2. No lock: take the spec's `stored` skills. If the spec came from folders, return null. For a task, add the lock and use the one that is stored.
3. Keep only locked skills that the spec still lists.
4. `ensure` the folder of the **locked** set, so its path stays the same for the whole task.
5. Record the turn and return the skills, with the locked descriptions, and the folders.

If step 4 fails, warn, record nothing and return null, so the turn runs from folders. S3 changes this to an error.

| Case | What happens |
|---|---|
| Timeout, stall, restart | The thread is the same, so the lock in the database is found. A swept folder is written again |
| A new attempt at the same message | `recordTurn` replaces the rows, as the turn itself is kept once per message |
| Skill removed from `agent.md` | Gone from the prompt and denied at once |
| Skill added, or `@n` changed | Applies to the next task |
| Subtask | Own thread, so own lock, maybe with newer versions than its parent |
| Thread that is no task | No lock. Published versions each turn, and the turn is recorded |
| Subagent that preloads skills | It uses the same plugin folders. `subagentsOf` (`sdk-options.ts:99`) drops a skill that is not in the turn's set |
| Spec now in folder mode, lock exists | The lock wins |

**`claude-sdk` runner.** After `prepareTurn` (`claude-sdk.runner.ts:125`) it calls the gateway and replaces `spec.skills`. This is before `claudeSystemPrompt`, so the prompt hash uses the locked descriptions. `sdkOptions` takes `skillFolders` and uses them in place of `claudeSkillPlugins(spec)`.

**`claude-cli` runner.** `claudeArgs` (`args.ts:166`) passes no plugin folder, so this runner names skills in the prompt but never loads them. No agent in `agents/` uses it. S2 gives it the locked descriptions and **records no turn**, since nothing could be loaded. For this the gateway input has `loads: boolean`. Loading skills there is out of scope.

**Evals**
- A trial is a task (`run-trial.use-case.ts:248`), so it gets its own lock and its turns are recorded.
- To compare two versions: run the suite, publish the other version, run it again. Then join `eval_results.task_id` with the skills of each task.
- Group by version, not by run. An edit in the middle of a run gives trials of both versions.
- A task without rows used folders, and its version is unknown.
- Later, S6 can test a draft by writing the lock of a trial before its first turn, because the first writer wins.

### 6. The cache on disk

`<folder of the database>/skill-cache/<setHash>/<plugin folder>/skills/<name>/…`

It sits beside the database, as the plugin registry does, so a sandbox with its own database never sweeps the live cache. This differs from the fixed `data/` in the contract.

- **Writing:** with `node:fs/promises`, into `.<setHash>-<random>` beside the target, then a rename. Files get mode 0444.
- **Two runs at once:** within the process they share one promise per hash. Between processes, the rename fails on a folder that exists, and that folder is checked and used.
- **Changed by hand:** each `ensure` reads the files and compares content hashes. On a difference it warns, moves the folder aside and writes it again. Otherwise the record of a turn could be false. Measured with a load of 25 on this machine: `builder` (15 files) 18 ms and `ui-designer` (63 files) 171 ms in the middle case, 267 and 635 ms for the first write. The reads stay asynchronous: blocking ones would be faster for that turn and would hold up the whole server.
- **Sweep:** once per start, after the seed sync, without waiting for it. It deletes sets that no open task has locked and that were not used for 7 days. `ensure` sets the folder's time on each use, which protects turns outside tasks. Temporary folders go after one day.
- Texts are read from SQLite synchronously, but only when a set is written.

### 7. The switch

`--skills-from store|folders`, default `store`, parsed once in `src/adapters/in/cli/arguments.ts` beside `--workflow-tool`.

- With `folders`, `main` builds no catalogue and no gateway. Every path is then today's code: no lock is read or written, and no turn is recorded.
- To switch the live server, add the flag to its start command and restart. A self-update starts the same command, so the flag stays.
- Locks survive. A running task may get its system prompt once more after each switch.
- An agent that lists a skill existing only in the store does not load in this mode. Run `skills export` before committing such an `agent.md`.

### 8. Shell at load time

**Yes, there is a setting: `disableSkillShellExecution?: boolean`** in `Settings`, `node_modules/@anthropic-ai/claude-agent-sdk/sdk.d.ts:9090-9093`, version 0.3.357. Its text: "Disable inline shell execution in skills and custom slash commands from user, project, or plugin sources. Commands are replaced with a placeholder instead of being run."

Our skills are loaded as local plugins, so it should cover them. Slice 2h proves it. Set it in `sdkOptions` (`settings`, line 69) and in `claudeSettings` (`args.ts:41`). It also applies to plugin agents.

## Slices

| | What | New files, without tests | After |
|---|---|---|---|
| 2a | `disableSkillShellExecution` in both runners | none | |
| 2b | Catalogue: core port, `published()` in the repository and its fake, `domain/model/skill-catalogue.ts` (resolves a reference), the store reader | 3 | 1f2 |
| 2c | Cache: port, `domain/model/skill-set.ts`, `setHash` in the content gateway, `fs-skill-cache.gateway.ts` | 3 | 1f2 |
| 2d | `loadSkills` with the catalogue, names without versions, `SkillDef.stored` | none | 2b |
| 2e | Locks: migration, port, repository, fake, tables | 3 | 1f2 |
| 2f | Passing the catalogue through: reader, `agents.ts`, repository, signature, `deps.ts`, its callers, the flag | none | 2d |
| 2g | `prepare-turn-skills` and the core gateway port | 4 | 2b, 2c, 2e |
| 2g2 | Both runners take the gateway; `sdkOptions` takes the folders | 1 (`claude/turn-skills.ts`) | 2f, 2g |
| 2g3 | Wiring of the gateway and of the sweep at start | 1 (`sweep-skill-cache` use case) | 2g2 |
| 2h | Trial with a real resumed session; fix what it shows | none | 2g3 |
| 2i | `get-task-skills` and `skills used --task <id>` | 2 | 2e, 1h |
| 2j | Guides, `CLAUDE.md`, ADR | none | 2h |

- **Together:** 2a, 2b, 2c and 2e share no file, except that 2b and 2e may both touch the feature's `index.ts`; only **2e** edits it. 2d can run beside 2e. 2i can run beside 2g2.
- 2b to 2e change no behaviour. 2f switches specs to the store. Until 2g2, Claude would still read folders, so **merge 2f to 2g3 to main together**.

## Changes to existing files

| File | Change | Slice |
|---|---|---|
| `src/adapters/out/claude/{args,sdk-options}.ts` | The setting; then `skillFolders` and the subagent filter | 2a, 2g2 |
| `src/core/agent/domain/model/agent-spec.ts` | `SkillDef.stored` | 2d |
| `src/adapters/out/definitions/skills.ts` | The table in section 2 | 2d |
| `src/adapters/out/definitions/{agents,fs-agent.repository}.ts` | A last optional argument `catalogue`, for core's agents only, also in `find` | 2f |
| `src/main/{stack,stack-core,stack-services,cli-entities,cli-context,cli-task-deps,cli-database-commands,run}.ts`, `arguments.ts` | Build the catalogue once per process and pass it on; the flag | 2f |
| `src/adapters/out/claude/{claude-sdk,claude-cli}.runner.ts` | An optional `turnSkills` in the settings, so constructors stay as they are | 2g2 |
| `src/main/{stack-dispatcher,stack-services,run}.ts` | The gateway and the cache folder | 2g3 |
| `src/core/shared/db-tables.ts`, schema tests, goldens | Two tables and the new number, as listed in `s1-store.md` | 2e |

**Merge with W7.** Only 2d and 2f touch its files, and only here:

| File | Our whole change |
|---|---|
| `fs-agent-folder.reader.ts` | One field in `AgentOptions`, one private field, one argument at line 172, names without versions at line 176 |
| `spec-cache.ts` | One optional last argument on `specsSignature` and `specLoader`, and one line in `out` |
| `deps.ts` | One optional argument on `entityDeps` and `startExplainer`, one option on `prologDeps`, and passing them on |

`git log --all` shows W7 slices 7e, 7f and 7g merged on its own branch. If that branch reaches main before 2f, build 2f on top of it.

## Tests to write first

**2a: `test/claude-args.test.ts`, `test/sdk-runner.test.ts`**
- Given any agent, when its settings are built for either runner, then `disableSkillShellExecution` is true.

**2b: `test/core/skills/skill-catalogue.test.ts`, `skill-catalogue.reader.test.ts`**
- Given version 2 published and 3 a draft, when `x`, `shared:x`, `x@1` and `x@3` are resolved, then they give 2, 2, 1 and `refused`.
- Given an archived or a project skill, when resolved, then it is `refused`; given an unknown name, then `absent`.
- Given an unchanged revision, when 100 names are resolved, then `published()` was called once.
- Given a repository that throws after one good read, when asked, then the last answer comes back and nothing is thrown. Given one that always throws, then `unavailable`.

**2c: `test/core/skills/skill-cache.test.ts`** (copy `skill-folder.test.ts`)
- Given a set, when ensured twice, then the files are exact and `load` ran only the first time.
- Given two gateways on one folder, when both ensure the same set at once, then both get whole folders and no temporary one is left.
- Given a file changed, added or deleted by hand, when ensured, then the folder is right again.
- Given a locked old set, a recent set and an unlocked old set, when swept, then only the last is gone.
- Given a fixed sample, when hashed, then `setHash` equals a hash written in the test.

**2d: `test/definition-skills-store.test.ts`** (copy `test/definition-load-errors.test.ts`)
- One test per row of the table in section 2.
- Given `x@3` and a subagent that lists `x`, when loaded, then the agent loads and the skill's name is `x`.
- Given a plugin agent and a catalogue, when loaded, then the catalogue is never asked.

**2e: `test/core/skills/skill-lock.repository.test.ts`**, over the fake and SQLite
- Given a lock, when another is added for the same key, then the first is returned.
- Given a message recorded twice, when read, then only the second record is there.
- Given a database at version 33, when opened, then the tables exist and old rows are unchanged.

**2f: `test/spec-cache.test.ts`, `test/core/skills/no-behaviour-change.test.ts`, `test/features/skills-start.test.ts`**
- Given cached specs, when a new version is published through another connection, then the next call has its description.
- Given no change, when the gate decides 10 times, then specs were loaded once.
- Given a store that fails after the first load, when the gate decides, then the decisions are as before and a skill that is not listed is still denied.
- Given an empty store, and a database at version 32, when a CLI command lists the agents, then all core agents load.
- Given `--skills-from folders` and an edited store, when loaded, then the specs equal those loaded without a store. This replaces S1's test that an edit changes nothing.
- Given this repo after a seed sync, when specs load from the store and from folders, then they differ only in `stored`, and the gate's facts are equal.

**2g: `test/core/skills/prepare-turn-skills.test.ts`**
- One test per row of the case table in section 5.
- Given a task on version 1, when 2 is published and the next turn starts, then it gets 1 and its description, and a new task gets 2.
- Given `ensure` fails, when prepared, then the answer is null and nothing is recorded.

**2g2: `test/sdk-runner.test.ts`**, with the fake `query`
- Given a task whose skill is edited between two turns, when the second runs, then the options hold the same folders and the prompt does not repeat the instructions.
- Given no gateway, when a turn runs, then the options are as today.

**2i: `test/features/skills-cli.test.ts`**
- Given two trials on two versions, when `skills used` is asked for both tasks, then each shows its version, and a task without rows shows `unknown`.

**2h, by hand, on a sandbox:** start a task that loads a skill, publish an edit, and resume the task after a forced timeout and after a server restart. Then do the same in a thread that is no task, where the folder path changes. Also load a test skill holding a harmless `` !`echo` `` from a local folder and see the placeholder. Write the results into this file.

## Done when

- `pnpm check` passes. Exit 75 means the tests did not run.
- `test/rules-golden.json`, `test/features/definitions-golden.json` and `test/prolog-facts.test.ts` are unchanged. `http-get.json` changes only by the two tables. If `stored` shows up in an agent's JSON, pick the fields in that mapper.
- Nothing changed under `agents/`, `shared/` and `rules/`.
- The two figures marked *measure* are written into this file.
- `pnpm sandbox` on an empty database: the first turn of `builder` runs from `skill-cache`, and `turn_skills` holds its versions.

## What S1's code shows to be wrong in the contracts

1. **`SkillFolderGateway.ensure`**: S1 already uses that name for the CLI's folder port. Use `SkillCacheGateway`.
2. **`resolve(ref, plugin?)`** returns only a problem. It needs the three kinds, or an empty store looks like a wrong reference. `plugin` is not needed before S7.
3. **Finding 8**, "`onStart` is too late for S2": with the fallback it is early enough, because no turn runs before it. It is too late for S3.
4. **The pinned version in the name** breaks `qualifiedSkill` and the check of subagents. Section 2 fixes both.
5. **Plugin agents that list core's `shared:<name>`** read core's `shared/` folder (`skills.ts:54`). S3 moves that folder before S7 exists, so these agents would stop loading. S3 must resolve that one case through the store, or keep the folder until S7.
6. **The record key** `(message_id, agent, skill_id, version)` cannot hold `x` and `shared:x` of one agent. Use `listed`.
7. **"Both runners"**: the CLI runner loads no skills at all.

## Choices made

1. One source per agent, not per skill.
2. If the cache cannot be written, the turn runs from folders and is not recorded.
3. The cache sits beside the database, and its content is checked on every turn.
4. A flag, not an environment variable or a stored setting, as for the server's other options.
5. Locks are never deleted. They are small and show later what a task used.
6. A wrong pin stops the agent from loading. Agents committed in this repo should therefore not pin, since a fresh seed has only version 1.

**ADR draft (slice 2j; number at merge): "A task keeps the skill versions it started with".** Context: an edit during a task changes the prompt and makes evals unreadable. Decision: the first turn stores a lock per thread and agent, later turns use it, and each turn records its versions. Rejected: published versions on every turn, and a lock shared by a whole task tree, because a subtask may start days later. Consequence: a bad version stays in running tasks until they end, and the way out is to cancel the task.

## Risks and open questions

- **Not verified:** how a resumed session reacts when the plugin folder's path changes. Inside a task the path is fixed. Slice 2h tests the rest.
- **Not verified:** the setting in section 8 was read in the types, not tried.
- **Assumed:** slice 1f2 puts the repository at `store.skills`. If it chose another key, use that.
- **Editing a skill file** on a running server no longer applies on the next turn. Slice 2j changes that promise in `CLAUDE.md`, and names `skills sync`.
- **First start:** the seed writes 58 skills in 58 transactions. *Measure* it. If it takes over 2 seconds, put the sync in one transaction.
- **Two roots since E12a.** `corePluginRoot` gives `definitionsDir` for what agents are loaded from and `serverRoot` for `data/`. Skills are read below the first.

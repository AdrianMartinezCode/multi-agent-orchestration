# Plan: one store of skills

- Status: accepted by the human on 2027-01-02 ([ADR 0224](../../decisions/0224-one-store-of-skills.md)). S1 is built, and slices 2a to 2c of S2; how to use it: [guide](../../guides/skills.md). Exact epics and contracts: [epics.md](epics.md); where they differ from this file, they win. Specs: [s1-store.md](s1-store.md), [s2-loading.md](s2-loading.md).
- Changes: [0078](../../decisions/0078-agent-skills.md), [0127](../../decisions/0127-shared-skills-architecture-fit.md), [0155](../../decisions/0155-plugin-skill-names.md).

## What we have

Measured on 2027-01-02, before the work began, on this checkout and, read-only, on the live database (turns since 2026-12-14).

- 60 skill folders with 58 distinct names. 7 are shared (`shared/skills/`), 53 sit in one agent's folder.
- Sharing exists, but an agent's own skill cannot be reused without moving it. `web-design-guidelines` was copied to three agents, byte for byte. It is the only name that occurs twice.
- An edit is a commit, a pull request and a server update. 65 commits have touched skills since the first ones on 2026-12-08.
- Nobody can see which version of a skill a turn used, so an eval cannot say that an edit helped.
- Skills are loaded about 1,100 times in that period. `shared:architecture-fit` leads with 196. Some, such as `architecture-guardrails`, `vitest` and `stuck-task-triage`, were never loaded although their agents ran.
- The page names an agent's skills, but has no place to read them.

## What others do

- The [Agent Skills specification](https://agentskills.io/specification) has no field for tags, scope or version, only a free `metadata` map. It advises a `SKILL.md` under 500 lines and 5,000 tokens.
- The [Agent SDK](https://code.claude.com/docs/en/agent-sdk/skills) needs each skill as a file on disk: "The SDK doesn't provide a programmatic API for registering them." A store must therefore write skills out before a run.
- [MLflow](https://mlflow.org/docs/latest/genai/prompt-registry/) keeps immutable versions and a movable alias. [Langfuse](https://langfuse.com/docs/prompt-management/features/prompt-version-control) rolls back by moving the `production` label.
- [SkillsBench](https://arxiv.org/abs/2602.12670): curated skills raised the pass rate from 33.9% to 50.5%. Skills that models wrote for themselves did worse than none in the three setups tried (8 to 12 points lower). Two or three skills per task helped more than four or more. The last two findings come from a summary of the paper, not its exact text.

The last point matters most here: an agent that writes its own skill in passing probably makes things worse. An edit needs evidence, a specialist and a way back.

## Where skills are stored

| Option | For | Against |
|---|---|---|
| Files in this repo (today) | Review and history for free | An edit takes a pull request and a server update, which is why people copy instead |
| A separate git repo | Real git history, edits without a release | Scopes, rights, use and the version per turn need a second store anyway, and it is one more thing to run on both planned stacks |
| **The database, versions never changed** | Edits apply on the next task; rights, use and version per turn in one place; the same model as [workflow shapes](../workflow-graphs/w2-store.md) | Claude needs files, so the disk holds a cache of them; a fresh clone needs a seed |

**Recommended: the database**, as the feature `src/features/skills/`, built like the store of workflow shapes.

- **A skill** has a name, scope, tags, status and a pointer to its published version.
- **A version** is a full snapshot: description, body, bundled files, who made it, in which task, why, and whether the thread was tainted. It is never changed or deleted. Diffs are computed from snapshots. Rolling back moves the pointer.
- **The disk is a cache.** The published versions that an agent lists give one content hash, which names a parent folder. Below it, plugin folders keep today's names, because Claude names a skill after its plugin folder. It is written only when it does not exist, so once per change and not once per run, and parallel runs share it. It is written asynchronously to a temporary folder and renamed into place, so the server does not stop and no run reads half a skill. Folders that no open task uses can be deleted. Measured here: 42 ms to write the skills of `builder`, 90 ms for `ui-designer`, the largest, and about 0.01 ms to see that a folder exists.
- **A task keeps its versions** until it ends, and each turn records them.
- **The seed** is one folder in the repo, `skills/<name>/`. Until S3 makes that folder, it is read from `shared/skills/` and `agents/*/skills/`. A start adds the skills the store does not have; after that the store is the source. When a release changes a seed that was also edited in the store, the new text becomes a draft and never overwrites the edit. `pnpm cli skills export` writes the store back to the folder.
- **Plugins** keep skills as files in their own repo. They are copied to the store when the plugin loads, with scope `plugin:<id>`, and are read-only there.

`plugin/skills/orchestrate` and `.claude/skills/add-agent` stay files: outside Claude Code sessions load them, not our agents.

## Scope and tags

They answer different questions, so they are separate fields.

- **Scope: who may use it.** `global`, `plugin:<id>` or `project:<path>`, as for shapes. The server enforces it. Agent definitions are read without a project, so agents can use `project:` skills only after a later step that adds them when a turn starts.
- **Tags: what it is about.** For example `testing`, `ui`, `review`, `evals`, `ml`, from a short fixed list. They only help people and agents find a skill, and grant nothing.

No scope means "belongs to one agent". `agent.md` lists what an agent uses (`skills: [review-method]`, or `review-method@3` to stay on a version), and the store derives who uses a skill. With 58 names and one true duplicate, no skill has to be renamed. `shared:<name>` keeps working during the move.

## Who changes a skill

A new agent, **`skill-editor`**, is the only agent that writes skills. It is kept small by its limits, not by its prompt:

- It changes **one skill per task**, and refuses a task that asks for more.
- It has the skill tools and read access. It has no shell, no file edits and no subagents.
- It runs on Sonnet with a cap of $0.50 and one short turn. A change that does not fit goes back to the caller.
- It looks for an existing skill first, and answers "extend this one" instead of making a near copy.

| Who | How |
|---|---|
| An agent, such as `builder` | `request_skill_change(skill, change, why)`. The server starts the small task by itself, so it meets neither the caller's depth limit nor its four open tasks. The request carries the caller's taint |
| A Claude desktop session | The same tool on agentbus, or `propose_skill_version` with the full text when the session and the human have already written it |
| The human | Edits on the page or with the CLI |

**What is published without asking:** a new version that passes the checks and is used by one agent, or belongs to one project. **What asks the human once:** a change to a skill that two or more agents use, a new global skill, anything from a tainted thread, and bundled scripts. The question shows the diff and who uses the skill.

**The checks** run in code on every write: format and size, name and scope, secrets, a description too close to another skill's. A named agent, tool or command that does not exist is a warning, since skills also describe other repos (that warning comes in S4).

**Against shortcuts:** the gate denies agents a write below a skill folder of this repo, and the refusal names `request_skill_change`. A test fails on a `SKILL.md` in an agent's folder. The easy way is then also the right one.

The alternative, where every agent edits skills directly, is rejected for the evidence above and because injected text in one skill would reach every agent that lists it. Sending changes to `team:dev` is rejected because it turns a paragraph into a spec, build and review.

## The page

A **Skills** tab, designed and built through `team:ui`.

- **List:** search, filters for scope, tag and agent, and for each skill its published version, number of users and loads in the last 30 days. Skills never loaded and drafts that wait are easy to find.
- **Skill:** the text as the agent reads it, its files, the agents that use it, and its versions with a diff between any two.
- **Actions:** edit, request a change, publish or reject a draft, roll back, archive.

## Epics

In this order; the slices and what collides with other work are in [epics.md](epics.md).

| # | Epic | Needs | State |
|---|---|---|---|
| S1 | The store: versions, checks, seed from today's folders, CLI, read routes | | Built and reviewed |
| S2 | Core agents load from the store; versions fixed per task, recorded per turn | S1 | Spec done, 2a to 2c built |
| S4 | Changes: agentbus tools, `skill-editor`, approvals | S2 | |
| S5a | Skills tab, read only | S1 | Place agreed with the workflow page: the tab right after Agents, and its scope filter reused when it is on main |
| S5b | Edit, publish, roll back and archive on the page | S4, S5a | |
| S3 | Move the skills to `skills/`, give them tags, remove the copies, refuse writes around the store | S2, the folder move of E12 | |
| S7 | Plugin skills in the store, read only | S2 | |
| S6 | Proof with real changes, an eval before and after, guides | S3, S4, S5b | |

## Risks

- **Other work in flight.** W7 rewrites agents' texts and skills, and the infrastructure plan moves the root folders and adds a second database. W7 is on main since 2027-01-02. S3 waits for the folder move ([E12](../infrastructure/e12-definitions-folder.md)), after which the folder is `agentbus/skills/`. S1 changes a few shared lists and goldens, which are small merges, and keeps storage behind a repository port.
- **The gate reads definitions on each decision** from a cache signed by files. S2 must add the store's state to that signature, or an edit is not seen.
- **A bad version reaches many agents at once.** That is why shared skills ask, versions are kept and a rollback takes one action.
- **Native and Antigravity agents** do not load skills today. Out of scope, but the store makes a `read_skill` tool simple later.

## Not checked

- Two of the outside sources were read only in part.
- How a resumed Claude session reacts when a skill's folder changes: tried in S2.

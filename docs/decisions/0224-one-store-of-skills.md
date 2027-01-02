# 0224. Skills live in one store, and one small agent edits them

- Status: accepted
- Date: 2027-01-02
- Supersedes, when its last epic lands: [0078](0078-agent-skills.md) and [0127](0127-shared-skills-architecture-fit.md) on where skills live, and [0155](0155-plugin-skill-names.md) on the names Claude sees

## Context

Of 60 skill folders, 53 belong to one agent and cannot be reused without moving them; one was copied to three agents. An edit takes a commit, a pull request and a server update. Nobody can see which version of a skill a turn used. The human wants one place for all skills, reuse between agents, versions, edits from outside this repo, and a section on the page. The [design](../plan/skill-store/README.md) has the measurements, the sources and the options.

## Decision

1. **The database is the source**, in the feature `src/features/skills/`, modelled on the store of workflow shapes ([0221](0221-workflow-graphs.md)). A version is a full snapshot that is never changed or deleted. A published pointer moves forward, and back for a rollback.
2. **The disk is a cache.** Claude loads skills only from files, so a set of versions is written once to a folder named by its content hash and reused.
3. **No skill belongs to an agent.** `skills:` in `agent.md` lists what an agent uses, by name or `name@version`. Who uses a skill is derived.
4. **Scope and tags are two fields.** Scope (`global`, `plugin:<id>`, `project:<path>`) is enforced. Tags only help to find a skill.
5. **`skill-editor` is the only agent that writes skills**: one skill per task, no shell, no file edits, $0.50. Other agents and outside sessions ask for a change, or an outside session proposes a full text. The human edits directly.
6. **The human is asked once, with the diff,** for a skill that two or more agents use, a new global skill, anything from a tainted thread, and bundled scripts. Other versions that pass the checks are published without asking.
7. **The repo keeps a seed**, `skills/<name>/`, that fills an empty database. A changed seed never overwrites an edit made in the store.

## Consequences

- An edit applies to the next task without a release.
- A backup of the database is now also the backup of skills edited since the last export.
- The gate's definitions cache must also follow the store.
- Skills that outside Claude Code sessions load (`plugin/skills/`, `.claude/skills/`) stay files.

## Alternatives considered

- Files in this repo: each edit is a release, which is why people copy.
- A separate git repository: history for free, but rights, use and the version per turn need a second store anyway.
- Every agent edits skills directly: skills that models wrote for themselves did worse than none in one benchmark, and injected text would reach every agent that lists the skill.

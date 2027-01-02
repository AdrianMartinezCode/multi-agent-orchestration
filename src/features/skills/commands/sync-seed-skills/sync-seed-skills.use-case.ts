// `sync-seed-skills`: does for each seed skill what `seedStep` says
// (docs/plan/skill-store/s1-store.md, "Seed"). One that cannot come in is
// reported and left as it was.
import type { Clock } from "../../../../core/shared/clock.ts";
import type { IdGenerator } from "../../../../core/shared/id.generator.ts";
import { SkillConflictError } from "../../domain/errors/skill-conflict.error.ts";
import { SkillNameTakenError } from "../../domain/errors/skill-name-taken.error.ts";
import { SkillRefusedError } from "../../domain/errors/skill-refused.error.ts";
import { seedStep } from "../../domain/model/seed-rule.ts";
import { Skill } from "../../domain/model/skill.ts";
import type { SkillTag } from "../../domain/model/skill-tag.ts";
import type { SkillAuthor } from "../../domain/model/skill-version.ts";
import {
  checkedWrite,
  versionContent,
} from "../../domain/model/skill-write.ts";
import type {
  SeedSkillChange,
  SeedSkillProblem,
  SeedSkillSync,
  SyncSeedSkillsPort,
} from "../../ports/in/sync-seed-skills.port.ts";
import type {
  SeedSkill,
  SeedSkillReader,
} from "../../ports/out/seed-skill.reader.ts";
import type { SkillRepository } from "../../ports/out/skill.repository.ts";
import type { SkillContentGateway } from "../../ports/out/skill-content.gateway.ts";
import type { SyncSeedSkillsCommand } from "./sync-seed-skills.command.ts";

const SEED: SkillAuthor = { kind: "seed", id: "seed", task: null };
const SCOPE = "global";

/** The stored skill after the seed's content came in, and how it did. */
type Brought = {
  readonly skill: Skill;
  readonly change?: Omit<SeedSkillChange, "name">;
};

/** What to tell of a seed whose write failed; anything else is thrown on. */
function problemsOf(name: string, error: unknown): SeedSkillProblem[] {
  if (error instanceof SkillRefusedError) {
    return error.problems.map((p) => ({ name, ...p }));
  }
  // Somebody else wrote at the same moment; the next start tries again.
  if (
    error instanceof SkillConflictError ||
    error instanceof SkillNameTakenError
  ) {
    return [{ name, at: "skill", problem: error.message }];
  }
  throw error;
}

export class SyncSeedSkillsUseCase implements SyncSeedSkillsPort {
  constructor(
    private readonly skills: Pick<
      SkillRepository,
      | "add"
      | "addVersion"
      | "decisions"
      | "findByName"
      | "list"
      | "save"
      | "versions"
    >,
    private readonly seed: SeedSkillReader,
    private readonly content: SkillContentGateway,
    private readonly ids: Pick<IdGenerator, "uuid">,
    private readonly clock: Pick<Clock, "now">,
  ) {}

  execute(_command: SyncSeedSkillsCommand): SeedSkillSync {
    const { skills, tags, problems: unread } = this.seed.all();
    const changes: SeedSkillChange[] = [];
    const problems: SeedSkillProblem[] = [...unread];
    for (const seed of skills) {
      const { name } = seed;
      const given = tags.get(name) ?? [];
      try {
        const { skill, change } = this.bring(seed, given);
        if (change) changes.push({ name, ...change });
        const tagged = this.tag(skill, given);
        if (tagged && !change) {
          const version = skill.publishedVersion ?? skill.latestVersion;
          changes.push({ name, step: "tag", version });
        }
      } catch (error) {
        problems.push(...problemsOf(name, error));
      }
    }
    return { changes, problems };
  }

  /** Does the seed's step; `tags` are those of a skill it creates. */
  private bring(seed: SeedSkill, tags: readonly SkillTag[]): Brought {
    const { name, files } = seed;
    const held = this.skills.findByName(name).find((s) => s.scope === SCOPE);
    const read = this.content.read(files);
    const hash = read.contentHash;
    const stored = held
      ? {
          skill: held,
          versions: this.skills.versions(held.id),
          decisions: this.skills.decisions(held.id),
        }
      : null;
    const step = seedStep(stored, hash);

    if (stored && step === "nothing") return { skill: stored.skill };
    if (stored && step === "mark") {
      const skill = Skill.seen(stored.skill, hash);
      this.skills.save(stored.skill, skill);
      // `mark` is only said of a skill with a published version.
      const version = skill.publishedVersion as number;
      return { skill, change: { step, version } };
    }

    const content = {
      ...versionContent(read),
      by: SEED,
      why: `The text of the seed skill \`${name}\` in the definitions folder.`,
      tainted: false,
      at: new Date(this.clock.now()).toISOString(),
    };
    const { skill, version, decision } = checkedWrite(
      { name, scope: SCOPE, files, frontmatter: read.frontmatter },
      this.skills.list(),
      () =>
        stored
          ? Skill.nextVersion(stored.skill, content, {
              basedOn: stored.skill.latestVersion,
              publish: step === "publish",
              decisions: stored.decisions,
              seedHash: hash,
            })
          : Skill.create(
              {
                id: this.ids.uuid(),
                name,
                scope: SCOPE,
                tags,
                seedHash: hash,
              },
              content,
              true,
            ),
    );
    if (stored) {
      this.skills.addVersion(stored.skill, skill, version, decision);
    } else {
      this.skills.add(skill, version, decision);
    }
    const done = stored ? (step as "publish" | "draft") : "create";
    return { skill, change: { step: done, version: version.version } };
  }

  /** Sets the seed's tags on a skill that has none; true when it did. */
  private tag(skill: Skill, tags: readonly SkillTag[]): boolean {
    if (skill.tags.length || !tags.length) return false;
    this.skills.save(skill, Skill.tag(skill, tags));
    return true;
  }
}

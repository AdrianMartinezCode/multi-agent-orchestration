import type { UseCase } from "../../../../core/shared/use-case.ts";
import type { SyncSeedSkillsCommand } from "../../commands/sync-seed-skills/sync-seed-skills.command.ts";
import type { SeedStep } from "../../domain/model/seed-rule.ts";

/** A skill a sync changed. `tag`: it got the seed's tags and nothing else. */
export type SeedSkillChange = {
  readonly name: string;
  readonly step: Exclude<SeedStep, "nothing"> | "tag";
  /** The version written; for `mark` and `tag` the published or latest one. */
  readonly version: number;
};

export type SeedSkillProblem = {
  /** Absent for a problem of the definitions folder. */
  readonly name?: string;
  readonly at: string;
  readonly problem: string;
};

export type SeedSkillSync = {
  readonly changes: readonly SeedSkillChange[];
  readonly problems: readonly SeedSkillProblem[];
};

/**
 * Brings the seed into the store. A seed that cannot come in is answered with
 * its problems, and the others go on.
 */
export interface SyncSeedSkillsPort
  extends UseCase<SyncSeedSkillsCommand, SeedSkillSync> {}

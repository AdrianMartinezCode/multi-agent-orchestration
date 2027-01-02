// The use cases of the skill store (docs/plan/skill-store/s1-store.md,
// "Use cases").
import type { ListAgentListingsPort } from "../../core/agent/ports/in/list-agent-listings.port.ts";
import type { Clock } from "../../core/shared/clock.ts";
import type { IdGenerator } from "../../core/shared/id.generator.ts";
import { CoreSkillUserReader } from "./adapters/out/core/core-skill-user.reader.ts";
import { FsSeedSkillReader } from "./adapters/out/fs/fs-seed-skill.reader.ts";
import { FsSkillFolderGateway } from "./adapters/out/fs/fs-skill-folder.gateway.ts";
import { YamlSkillContentGateway } from "./adapters/out/json/yaml-skill-content.gateway.ts";
import { ArchiveSkillUseCase } from "./commands/archive-skill/archive-skill.use-case.ts";
import { ChangeSkillUseCase } from "./commands/change-skill/change-skill.use-case.ts";
import { CreateSkillUseCase } from "./commands/create-skill/create-skill.use-case.ts";
import { DecideSkillVersionUseCase } from "./commands/decide-skill-version/decide-skill-version.use-case.ts";
import { SyncSeedSkillsUseCase } from "./commands/sync-seed-skills/sync-seed-skills.use-case.ts";
import { TagSkillUseCase } from "./commands/tag-skill/tag-skill.use-case.ts";
import { WriteSkillFolderUseCase } from "./commands/write-skill-folder/write-skill-folder.use-case.ts";
import type { ArchiveSkillPort } from "./ports/in/archive-skill.port.ts";
import type { ChangeSkillPort } from "./ports/in/change-skill.port.ts";
import type { CreateSkillPort } from "./ports/in/create-skill.port.ts";
import type { DecideSkillVersionPort } from "./ports/in/decide-skill-version.port.ts";
import type { GetSkillPort } from "./ports/in/get-skill.port.ts";
import type { ListSkillsPort } from "./ports/in/list-skills.port.ts";
import type { ReadSkillFolderPort } from "./ports/in/read-skill-folder.port.ts";
import type { SyncSeedSkillsPort } from "./ports/in/sync-seed-skills.port.ts";
import type { TagSkillPort } from "./ports/in/tag-skill.port.ts";
import type { WriteSkillFolderPort } from "./ports/in/write-skill-folder.port.ts";
import type { SkillRepository } from "./ports/out/skill.repository.ts";
import { GetSkillUseCase } from "./queries/get-skill/get-skill.use-case.ts";
import { ListSkillsUseCase } from "./queries/list-skills/list-skills.use-case.ts";
import { ReadSkillFolderUseCase } from "./queries/read-skill-folder/read-skill-folder.use-case.ts";

export type SkillUseCases = {
  create: CreateSkillPort;
  change: ChangeSkillPort;
  decide: DecideSkillVersionPort;
  archive: ArchiveSkillPort;
  tag: TagSkillPort;
  syncSeed: SyncSeedSkillsPort;
  get: GetSkillPort;
  list: ListSkillsPort;
  readFolder: ReadSkillFolderPort;
  writeFolder: WriteSkillFolderPort;
};

declare module "../types.ts" {
  interface FeatureUseCases {
    skills: SkillUseCases;
  }
}

export function skillModule({
  skills,
  listAgentListings,
  definitionsDir,
  ids,
  clock,
}: {
  skills: SkillRepository;
  /** Who lists a skill, and which agents do not load. */
  listAgentListings: ListAgentListingsPort;
  /** The folder whose seed skills the sync reads. */
  definitionsDir: string;
  ids: IdGenerator;
  clock: Clock;
}): SkillUseCases {
  const content = new YamlSkillContentGateway();
  const users = new CoreSkillUserReader(listAgentListings);
  const folders = new FsSkillFolderGateway();
  return {
    create: new CreateSkillUseCase(skills, content, ids, clock),
    change: new ChangeSkillUseCase(skills, content, clock),
    decide: new DecideSkillVersionUseCase(skills, clock),
    archive: new ArchiveSkillUseCase(skills, users),
    tag: new TagSkillUseCase(skills),
    syncSeed: new SyncSeedSkillsUseCase(
      skills,
      new FsSeedSkillReader(definitionsDir),
      content,
      ids,
      clock,
    ),
    get: new GetSkillUseCase(skills, users),
    list: new ListSkillsUseCase(skills, users),
    readFolder: new ReadSkillFolderUseCase(folders, content),
    writeFolder: new WriteSkillFolderUseCase(folders),
  };
}

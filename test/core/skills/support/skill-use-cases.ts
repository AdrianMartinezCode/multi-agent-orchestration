// The use cases that write skills, wired for the `*-skill` tests.

import { YamlSkillContentGateway } from "../../../../src/features/skills/adapters/out/json/yaml-skill-content.gateway.ts";
import { ChangeSkillCommand } from "../../../../src/features/skills/commands/change-skill/change-skill.command.ts";
import { ChangeSkillUseCase } from "../../../../src/features/skills/commands/change-skill/change-skill.use-case.ts";
import { CreateSkillCommand } from "../../../../src/features/skills/commands/create-skill/create-skill.command.ts";
import { CreateSkillUseCase } from "../../../../src/features/skills/commands/create-skill/create-skill.use-case.ts";
import { SkillRefusedError } from "../../../../src/features/skills/domain/errors/skill-refused.error.ts";
import { Skill } from "../../../../src/features/skills/domain/model/skill.ts";
import type {
  SkillAuthor,
  SkillFile,
} from "../../../../src/features/skills/domain/model/skill-version.ts";
import type { SkillRepository } from "../../../../src/features/skills/ports/out/skill.repository.ts";
import { InMemorySkillRepository } from "../../fakes/in-memory-skill.repository.ts";

export const human: SkillAuthor = { kind: "human", id: "adrian", task: null };

export const builder: SkillAuthor = {
  kind: "agent",
  id: "builder",
  task: "t1",
};

export const NOW = "2027-01-01T00:00:00.000Z";

export const gateway = new YamlSkillContentGateway();

export const skillMd = (
  name = "demo",
  description = "Cuts a release.",
  body = "Do the thing.",
) => `---\nname: ${name}\ndescription: ${description}\n---\n${body}\n`;

/** The files of a good skill: its SKILL.md alone. */
export const filesOf = (
  name?: string,
  description?: string,
  body?: string,
): SkillFile[] => [
  { path: "SKILL.md", text: skillMd(name, description, body) },
];

type Creation = {
  by?: SkillAuthor;
  name?: string;
  files?: SkillFile[];
  why?: string;
  tainted?: boolean;
  publish?: boolean;
  scope?: string;
  tags?: string[];
};

type Change = Omit<Creation, "tags"> & { basedOn?: number };

export function world(skills: SkillRepository = new InMemorySkillRepository()) {
  let made = 0;
  const ids = { uuid: () => `id-${++made}` };
  const clock = { now: () => Date.parse(NOW) };
  const creator = new CreateSkillUseCase(skills, gateway, ids, clock);
  const changer = new ChangeSkillUseCase(skills, gateway, clock);

  /** Creates the published global skill `demo`, unless told otherwise. */
  const create = ({
    by = builder,
    name = "demo",
    files = filesOf(name),
    why = "First version.",
    tainted = false,
    publish = true,
    scope,
    tags,
  }: Creation = {}) =>
    creator.execute(
      new CreateSkillCommand(
        by,
        name,
        files,
        why,
        tainted,
        publish,
        scope,
        tags,
      ),
    );

  /** Changes the body of `demo`, from version 1, unless told otherwise. */
  const change = ({
    by = builder,
    name = "demo",
    basedOn = 1,
    files = filesOf(name, undefined, "Do it better."),
    why = "Clearer.",
    tainted = false,
    publish = true,
    scope,
  }: Change = {}) =>
    changer.execute(
      new ChangeSkillCommand(
        by,
        name,
        basedOn,
        files,
        why,
        tainted,
        publish,
        scope,
      ),
    );

  const archive = (skill: Skill) =>
    skills.save(skill, Skill.archive(skill, []));

  return { skills, create, change, archive };
}

export function refusal(work: () => unknown) {
  try {
    work();
  } catch (error) {
    if (error instanceof SkillRefusedError) return error.problems;
    throw error;
  }
  throw new Error("expected a refusal");
}

export const places = (problems: ReturnType<typeof refusal>) =>
  problems.map((p) => p.at);

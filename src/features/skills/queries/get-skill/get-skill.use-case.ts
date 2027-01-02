// `get-skill`: one skill by id or reference, with one version's texts. The human
// reads it, so a draft or rejected version can be asked for by number.
import { SkillNotFoundError } from "../../domain/errors/skill-not-found.error.ts";
import type { Skill } from "../../domain/model/skill.ts";
import type { SkillDetail } from "../../domain/model/skill-detail.ts";
import { readSkillRef, type SkillRef } from "../../domain/model/skill-ref.ts";
import { scopeOfRef } from "../../domain/model/skill-use.ts";
import { isDraft } from "../../domain/model/skill-version.ts";
import type { GetSkillPort } from "../../ports/in/get-skill.port.ts";
import type { SkillRepository } from "../../ports/out/skill.repository.ts";
import type { SkillUserReader } from "../../ports/out/skill-user.reader.ts";
import type { GetSkillQuery } from "./get-skill.query.ts";

const LIST = "`skills list --all` shows every skill.";

export class GetSkillUseCase implements GetSkillPort {
  constructor(
    private readonly skills: Pick<
      SkillRepository,
      "get" | "findByName" | "version" | "versions" | "decisions"
    >,
    private readonly users: Pick<SkillUserReader, "usersOf">,
  ) {}

  execute({ ref, version }: GetSkillQuery): SkillDetail {
    const byId = this.skills.get(ref);
    const parsed = byId ? null : readSkillRef(ref);
    const skill = byId ?? this.named(ref, parsed);
    const asked =
      version ??
      parsed?.version ??
      skill.publishedVersion ??
      skill.latestVersion;
    const held = this.skills.version(skill.id, asked);
    if (!held) {
      throw new SkillNotFoundError(
        `The skill \`${skill.name}\` has no version ${asked}; its latest is ${skill.latestVersion}.`,
      );
    }
    const versions = this.skills.versions(skill.id);
    const decisions = this.skills.decisions(skill.id);
    return {
      skill,
      version: held,
      versions,
      drafts: versions
        .map((v) => v.version)
        .filter((n) => isDraft(n, decisions)),
      decisions,
      usedBy: this.users.usersOf(skill),
    };
  }

  /**
   * The skill `ref` names. A global name and a project name never clash, so a
   * plain name also finds the skill of the one project that has it.
   */
  private named(ref: string, parsed: SkillRef | null): Skill {
    if (!parsed) {
      throw new SkillNotFoundError(
        `No skill \`${ref}\`. Give an id, a name or shared:<plugin>.<name>; ${LIST}`,
      );
    }
    const all = this.skills.findByName(parsed.name);
    const scope = scopeOfRef(parsed);
    const exact = all.find((s) => s.scope === scope);
    if (exact) return exact;
    if (parsed.plugin === null) {
      const projects = all.filter((s) => s.scope.startsWith("project:"));
      const [only] = projects;
      if (only && projects.length === 1) return only;
      if (projects.length > 1) {
        throw new SkillNotFoundError(
          `Several projects have a skill \`${parsed.name}\`; read one by its id: ${projects.map((s) => `${s.id} (${s.scope})`).join(", ")}.`,
        );
      }
    }
    const inPlugins = all.flatMap((s) =>
      s.scope.startsWith("plugin:")
        ? [`shared:${s.scope.slice("plugin:".length)}.${s.name}`]
        : [],
    );
    throw new SkillNotFoundError(
      inPlugins.length
        ? `No skill \`${ref}\`; use ${inPlugins.join(" or ")}.`
        : `No skill \`${ref}\`. ${LIST}`,
    );
  }
}

// `skills export`: published global skills as folders below `--to`.

import { join } from "node:path";
import { UsageError } from "../../../../../adapters/in/cli/usage-error.ts";
import { WriteSkillFolderCommand } from "../../../commands/write-skill-folder/write-skill-folder.command.ts";
import { SkillRefusedError } from "../../../domain/errors/skill-refused.error.ts";
import type { Skill } from "../../../domain/model/skill.ts";
import { GetSkillQuery } from "../../../queries/get-skill/get-skill.query.ts";
import { ListSkillsQuery } from "../../../queries/list-skills/list-skills.query.ts";
import { answer, type Ctx, stored, textFlag } from "./format.cli.ts";

/** The named skill, or every active one that can be exported. */
function asked(ctx: Ctx, name: string | undefined): readonly Skill[] {
  if (name === undefined) {
    const all = ctx.features.skills.list.execute(
      new ListSkillsQuery({ scope: "global" }),
    );
    return all.map((s) => s.skill).filter((s) => s.publishedVersion !== null);
  }
  const skill = stored(ctx, name);
  if (skill.scope !== "global" || skill.publishedVersion === null) {
    const why =
      skill.scope === "global"
        ? "has no published version"
        : `is in the scope ${skill.scope}`;
    throw new Error(
      `only published global skills are exported; \`${name}\` ${why}`,
    );
  }
  return [skill];
}

export function exportSkillCommand(ctx: Ctx, rest: string[]): void {
  const [name, extra] = rest;
  if (extra !== undefined) {
    throw new UsageError("skills export takes one <name> at most");
  }
  const to = textFlag(ctx, "to");
  if (to === undefined) throw new UsageError("skills export needs --to <dir>");
  const { get, writeFolder } = ctx.features.skills;
  const exported: { name: string; version: number; dir: string }[] = [];
  const refused: { at: string; problem: string }[] = [];
  for (const skill of asked(ctx, name)) {
    const { version } = get.execute(new GetSkillQuery(skill.id));
    // The skill's own folder: a forced write replaces all of what it is given.
    const dir = join(to, skill.name);
    try {
      writeFolder.execute(
        new WriteSkillFolderCommand(
          dir,
          version.files,
          ctx.flags.force === true,
        ),
      );
      exported.push({ name: skill.name, version: version.version, dir });
    } catch (e) {
      // The others are still written.
      if (!(e instanceof SkillRefusedError)) throw e;
      refused.push(...e.problems);
    }
  }
  const written = exported.map(
    (e) => `exported ${e.name} version ${e.version} to ${e.dir}`,
  );
  if (refused.length > 0) {
    // What was written is still said; with --json a refusal leaves stdout empty.
    if (!ctx.json) for (const line of written) ctx.out(line);
    throw new SkillRefusedError(refused);
  }
  answer(ctx, { exported }, () =>
    written.length === 0 ? ["no published global skill to export"] : written,
  );
}

// `skills publish|reject|archive|restore|tag`: what changes a skill but not its
// files.

import { UsageError } from "../../../../../adapters/in/cli/usage-error.ts";
import { ArchiveSkillCommand } from "../../../commands/archive-skill/archive-skill.command.ts";
import { DecideSkillVersionCommand } from "../../../commands/decide-skill-version/decide-skill-version.command.ts";
import { TagSkillCommand } from "../../../commands/tag-skill/tag-skill.command.ts";
import { args, type Ctx, HUMAN, names, textFlag } from "./format.cli.ts";

export function decideSkillCommand(
  ctx: Ctx,
  rest: string[],
  kind: "published" | "rejected",
): void {
  const verb = kind === "published" ? "publish" : "reject";
  const usage = `${verb} needs <name>@<n>`;
  const [ref = ""] = args(rest, 1, usage);
  const [, name, version] = /^([^@]+)@([1-9]\d*)$/.exec(ref) ?? [];
  if (name === undefined) throw new UsageError(`skills ${usage}`);
  const { skill } = ctx.features.skills.decide.execute(
    new DecideSkillVersionCommand(
      HUMAN,
      name,
      Number(version),
      kind,
      textFlag(ctx, "scope"),
    ),
  );
  const data = { skill, version: Number(version) };
  ctx.out(
    ctx.json
      ? JSON.stringify(data)
      : `${kind} ${skill.name} version ${version}`,
  );
}

export function archiveSkillCommand(
  ctx: Ctx,
  rest: string[],
  archive: boolean,
): void {
  const verb = archive ? "archive" : "restore";
  const [name = ""] = args(rest, 1, `${verb} needs <name>`);
  const skill = ctx.features.skills.archive.execute(
    new ArchiveSkillCommand(name, archive, textFlag(ctx, "scope")),
  );
  ctx.out(ctx.json ? JSON.stringify({ skill }) : `${verb}d ${skill.name}`);
}

export function tagSkillCommand(ctx: Ctx, rest: string[]): void {
  const [name = "", tags = ""] = args(rest, 2, "tag needs <name> <tags>");
  const skill = ctx.features.skills.tag.execute(
    new TagSkillCommand(name, names(tags), textFlag(ctx, "scope")),
  );
  ctx.out(
    ctx.json
      ? JSON.stringify({ skill })
      : `${skill.name} tags: ${skill.tags.join(", ") || "none"}`,
  );
}

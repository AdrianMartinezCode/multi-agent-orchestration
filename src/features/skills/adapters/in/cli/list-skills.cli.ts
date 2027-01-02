import { table } from "../../../../../adapters/in/cli/table.ts";
import { UsageError } from "../../../../../adapters/in/cli/usage-error.ts";
import type { SkillListing } from "../../../domain/model/skill-detail.ts";
import type { SkillScope } from "../../../domain/model/skill-scope.ts";
import { SKILL_TAGS, type SkillTag } from "../../../domain/model/skill-tag.ts";
import { ListSkillsQuery } from "../../../queries/list-skills/list-skills.query.ts";
import { answer, args, type Ctx, textFlag } from "./format.cli.ts";

function tagFlag(ctx: Ctx): SkillTag | undefined {
  const raw = textFlag(ctx, "tag");
  if (raw === undefined) return undefined;
  if (!(SKILL_TAGS as readonly string[]).includes(raw)) {
    throw new UsageError(`--tag is one of: ${SKILL_TAGS.join(", ")}`);
  }
  return raw as SkillTag;
}

const short = (text: string) =>
  text.length > 80 ? `${text.slice(0, 79)}…` : text;

function row(s: SkillListing, all: boolean): string[] {
  const { skill, drafts, description } = s;
  const published = skill.publishedVersion;
  return [
    skill.name,
    skill.scope,
    published === null ? "unpublished" : `v${published}`,
    ...(all ? [skill.status] : []),
    drafts === 0 ? "" : `${drafts} draft${drafts === 1 ? "" : "s"}`,
    skill.tags.join(","),
    short((description ?? "").replace(/\s+/g, " ")),
  ];
}

export function listSkillsCommand(ctx: Ctx, rest: string[]): void {
  args(rest, 0, "list takes no argument");
  const all = ctx.flags.all === true;
  const scope = textFlag(ctx, "scope");
  const tag = tagFlag(ctx);
  const agent = textFlag(ctx, "agent");
  const { list } = ctx.features.skills;
  const skills = list.execute(
    new ListSkillsQuery({
      all,
      ...(scope !== undefined && { scope: scope as SkillScope }),
      ...(tag !== undefined && { tag }),
      ...(agent !== undefined && { agent }),
      ...(ctx.flags.drafts === true && { drafts: true }),
    }),
  );
  answer(ctx, { skills }, () => {
    if (skills.length > 0) return table(skills.map((s) => row(s, all)));
    return list.execute(new ListSkillsQuery({ all: true })).length === 0
      ? [
          "no skills yet; `pnpm cli skills sync` fills the store from the seed folders",
        ]
      : ["no skill matches; `pnpm cli skills list --all` shows every skill"];
  });
}

// `skills add` and `skills change`: a folder on disk into the store.

import { UsageError } from "../../../../../adapters/in/cli/usage-error.ts";
import { ChangeSkillCommand } from "../../../commands/change-skill/change-skill.command.ts";
import { CreateSkillCommand } from "../../../commands/create-skill/create-skill.command.ts";
import { SkillRefusedError } from "../../../domain/errors/skill-refused.error.ts";
import type { SkillFile } from "../../../domain/model/skill-version.ts";
import type { WrittenSkill } from "../../../domain/model/skill-write.ts";
import type { SkillFolderRead } from "../../../ports/in/read-skill-folder.port.ts";
import { GetSkillQuery } from "../../../queries/get-skill/get-skill.query.ts";
import { ReadSkillFolderQuery } from "../../../queries/read-skill-folder/read-skill-folder.query.ts";
import {
  args,
  type Ctx,
  HUMAN,
  names,
  stored,
  textFlag,
} from "./format.cli.ts";

type Change = { path: string; change: "added" | "changed" | "removed" };

/** A folder read whole; one that cannot be is refused with every problem. */
function folder(ctx: Ctx, dir: string): SkillFolderRead {
  const read = ctx.features.skills.readFolder.execute(
    new ReadSkillFolderQuery(dir),
  );
  if (read.problems.length > 0) throw new SkillRefusedError(read.problems);
  return read;
}

/** What differs between the files of two versions, by path. */
function changes(
  before: readonly SkillFile[],
  after: readonly SkillFile[],
): Change[] {
  const old = new Map(before.map((f) => [f.path, f.text]));
  const now = new Set(after.map((f) => f.path));
  const differing = after.flatMap(({ path, text }): Change[] => {
    if (!old.has(path)) return [{ path, change: "added" }];
    return old.get(path) === text ? [] : [{ path, change: "changed" }];
  });
  const removed = before
    .filter((f) => !now.has(f.path))
    .map(({ path }): Change => ({ path, change: "removed" }));
  return [...differing, ...removed];
}

/** The texts are left out: the writer has the folder. */
function data({ skill, version, warnings }: WrittenSkill) {
  const paths = version.files.map((f) => f.path);
  return { skill, version: { ...version, files: paths }, warnings };
}

const warningLines = ({ warnings }: WrittenSkill) =>
  warnings.map((w) => `warning: ${w.at}: ${w.problem}`);

export function addSkillCommand(ctx: Ctx, rest: string[]): void {
  const [dir = ""] = args(rest, 1, "add needs <folder>");
  const read = folder(ctx, dir);
  const written = ctx.features.skills.create.execute(
    new CreateSkillCommand(
      HUMAN,
      // With no name in SKILL.md, the checks say what is wrong with it.
      read.name ?? "",
      read.files,
      textFlag(ctx, "why") ?? "added with `skills add`",
      false,
      ctx.flags.draft !== true,
      textFlag(ctx, "scope"),
      names(textFlag(ctx, "tags") ?? ""),
    ),
  );
  if (ctx.json) {
    ctx.out(JSON.stringify(data(written)));
    return;
  }
  for (const line of warningLines(written)) ctx.out(line);
  const { skill, version } = written;
  const draft = ctx.flags.draft === true ? " as a draft" : "";
  ctx.out(
    `added ${skill.name} version ${version.version} in scope ${skill.scope}${draft} (${skill.id})`,
  );
}

function baseFlag(ctx: Ctx): number | undefined {
  const raw = textFlag(ctx, "base");
  if (raw === undefined) return undefined;
  const base = Number(raw);
  if (!Number.isInteger(base) || base < 1) {
    throw new UsageError(`--base must be a positive integer, got '${raw}'`);
  }
  return base;
}

export function changeSkillCommand(ctx: Ctx, rest: string[]): void {
  const [name = "", dir = ""] = args(rest, 2, "change needs <name> <folder>");
  const why = textFlag(ctx, "why");
  if (why === undefined) throw new UsageError("skills change needs --why");
  const asked = baseFlag(ctx);
  const skill = stored(ctx, name);
  const base = asked ?? skill.latestVersion;
  const { get, change } = ctx.features.skills;
  const { version: from } = get.execute(new GetSkillQuery(skill.id, base));
  const { files } = folder(ctx, dir);
  const differs = changes(from.files, files);
  // Said before the write, so a refused one shows it too.
  if (!ctx.json) {
    for (const d of differs) ctx.out(`${d.change} ${d.path}`);
  }
  const publish = ctx.flags.draft !== true;
  const written = change.execute(
    new ChangeSkillCommand(
      HUMAN,
      name,
      base,
      files,
      why,
      false,
      publish,
      skill.scope,
    ),
  );
  if (ctx.json) {
    ctx.out(JSON.stringify({ ...data(written), changes: differs }));
    return;
  }
  for (const line of warningLines(written)) ctx.out(line);
  const stands = publish ? "stored and published" : "stored as a draft";
  ctx.out(`${name} version ${written.version.version} ${stands}`);
}

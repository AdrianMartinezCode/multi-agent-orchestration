// What the `skills` commands share: their context, their arguments and their
// output.

import { UsageError } from "../../../../../adapters/in/cli/usage-error.ts";
import type { CliCommand } from "../../../../adapter-types.ts";
import type { Skill } from "../../../domain/model/skill.ts";
import { skillNamed } from "../../../domain/model/skill-named.ts";
import { ListSkillsQuery } from "../../../queries/list-skills/list-skills.query.ts";

export type Ctx = Parameters<CliCommand["run"]>[0];

export const HUMAN = { kind: "human", id: "human", task: null } as const;

/** The arguments a subcommand takes, exactly `count` of them. */
export function args(
  given: string[],
  count: number,
  usage: string,
): readonly string[] {
  if (given.length !== count) throw new UsageError(`skills ${usage}`);
  return given;
}

/** A flag that takes a value, when given. */
export function textFlag({ flags }: Ctx, name: string): string | undefined {
  const value = flags[name];
  return typeof value === "string" ? value : undefined;
}

/** `a,b` as its names. */
export const names = (raw: string): string[] =>
  raw
    .split(",")
    .map((name) => name.trim())
    .filter((name) => name !== "");

/** The skill a write names, in `--scope` when several scopes hold the name. */
export function stored(ctx: Ctx, name: string): Skill {
  const all = ctx.features.skills.list.execute(
    new ListSkillsQuery({ all: true }),
  );
  return skillNamed(
    all.map((s) => s.skill).filter((s) => s.name === name),
    name,
    textFlag(ctx, "scope"),
  );
}

/** With `--json` the data alone, else the lines. */
export function answer(
  ctx: Ctx,
  data: unknown,
  lines: () => readonly string[],
): void {
  if (ctx.json) {
    ctx.out(JSON.stringify(data));
    return;
  }
  for (const line of lines()) ctx.out(line);
}

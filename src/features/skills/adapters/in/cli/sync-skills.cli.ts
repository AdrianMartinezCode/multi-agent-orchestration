import { SyncSeedSkillsCommand } from "../../../commands/sync-seed-skills/sync-seed-skills.command.ts";
import { args, type Ctx } from "./format.cli.ts";

const DONE = {
  create: "created",
  mark: "marked as exported",
  publish: "published",
  draft: "drafted",
  tag: "tagged",
} as const;

/** 1 when a seed could not come in. */
export function syncSkillsCommand(ctx: Ctx, rest: string[]): number {
  args(rest, 0, "sync takes no argument");
  const sync = ctx.features.skills.syncSeed.execute(
    new SyncSeedSkillsCommand(),
  );
  const { changes, problems } = sync;
  const code = problems.length > 0 ? 1 : 0;
  if (ctx.json) {
    ctx.out(JSON.stringify(sync));
    return code;
  }
  for (const c of changes) {
    ctx.out(`${DONE[c.step]} ${c.name} version ${c.version}`);
  }
  for (const p of problems) {
    const who = p.name === undefined ? "" : `${p.name}: `;
    ctx.out(`problem: ${who}${p.at}: ${p.problem}`);
  }
  if (changes.length === 0 && problems.length === 0) ctx.out("up to date");
  return code;
}

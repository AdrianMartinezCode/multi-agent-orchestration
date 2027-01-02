// The sync of the seed skills at the server's start: it never stops the start,
// and says something only when something changed or went wrong.
import { SyncSeedSkillsCommand } from "../../../commands/sync-seed-skills/sync-seed-skills.command.ts";
import type {
  SeedSkillChange,
  SyncSeedSkillsPort,
} from "../../../ports/in/sync-seed-skills.port.ts";

/** What the line says of each step. */
const SAID: Record<SeedSkillChange["step"], string> = {
  create: "created",
  publish: "published",
  draft: "waiting as drafts",
  mark: "marked as exported",
  tag: "tagged",
};

/** A larger group of one step is only counted: a first start creates them all. */
const NAMED_AT_MOST = 5;

const oneLine = (text: string) => text.replace(/\s*\n\s*/g, " ");

function summary(changes: readonly SeedSkillChange[]): string {
  return [...Map.groupBy(changes, ({ step }) => step)]
    .map(([step, group]) => {
      const counted = `${group.length} ${SAID[step]}`;
      if (group.length > NAMED_AT_MOST) return counted;
      const names = group.map((c) => `${c.name}@${c.version}`).join(", ");
      return `${counted} (${names})`;
    })
    .join("; ");
}

export function syncSeedSkillsAtStart(sync: SyncSeedSkillsPort): void {
  try {
    const { changes, problems } = sync.execute(new SyncSeedSkillsCommand());
    if (changes.length > 0) console.log(`seed skills: ${summary(changes)}`);
    for (const { name, at, problem } of problems) {
      const where = name === undefined ? at : `${name}: ${at}`;
      console.warn(oneLine(`seed skills: ${where}: ${problem}`));
    }
  } catch (e) {
    const why = e instanceof Error ? e.message : String(e);
    console.warn(oneLine(`seed skills: not synced: ${why}`));
  }
}

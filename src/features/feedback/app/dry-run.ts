// The dry run of the reaction reader (ADR 0172): what it would rate in past
// transcripts, with the real reader, without writing anything. Pure: the
// transcripts and the database are read by the adapter that calls it.

import type { Task } from "../../../ports/store/task.ts";
import type { ReactionReader, ReadRating } from "../ports/reader.ts";
import { candidatesAmong } from "./reactions.ts";

export type DryRunMessage = {
  uuid: string;
  /** When the human wrote it, ISO. */
  at: string;
  /** When the human's message before it was written, ISO, or null. */
  prevAt: string | null;
  text: string;
};

/** One transcript: the tasks it created and the human's messages in it. */
export type DryRunTranscript = {
  tasks: string[];
  messages: DryRunMessage[];
};

export type DryRunLine = {
  task: string | null;
  /** `unread` when the call failed or its answer was discarded. */
  rating: ReadRating | "unread";
  quote: string | null;
  lesson: string | null;
  costUsd: number | null;
};

export type DryRunReport = {
  lines: DryRunLine[];
  totalCostUsd: number;
  /** Total over the calls made, null with no call. */
  meanCostUsd: number | null;
  ratings: Record<ReadRating | "unread", number>;
};

export type DryRunDeps = {
  taskOf(id: string): Task | null;
  reader: ReactionReader;
  model: string;
};

/**
 * Reads each message that has candidate tasks, one call after the other. A
 * message with no candidate makes no call, as on the live path.
 */
export async function dryRun(
  deps: DryRunDeps,
  transcripts: DryRunTranscript[],
): Promise<DryRunReport> {
  const lines: DryRunLine[] = [];
  const ratings = { good: 0, mixed: 0, bad: 0, none: 0, unread: 0 };
  let total = 0;
  for (const t of transcripts) {
    const tasks: Task[] = [];
    for (const id of new Set(t.tasks)) {
      const task = deps.taskOf(id);
      if (task) tasks.push(task);
    }
    for (const m of t.messages) {
      const candidates = candidatesAmong(tasks, m);
      if (candidates.length === 0) continue;
      const { reading, costUsd } = await deps.reader.read({
        text: m.text,
        candidates,
        model: deps.model,
      });
      const rating = reading?.rating ?? "unread";
      ratings[rating]++;
      total += costUsd ?? 0;
      lines.push({
        task: reading?.task ?? null,
        rating,
        quote: reading?.quote ?? null,
        lesson: reading?.lesson ?? null,
        costUsd,
      });
    }
  }
  return {
    lines,
    totalCostUsd: total,
    meanCostUsd: lines.length > 0 ? total / lines.length : null,
    ratings,
  };
}

const money = (v: number | null) => (v === null ? "$-" : `$${v.toFixed(4)}`);
const quoted = (v: string | null) => (v === null ? "-" : JSON.stringify(v));

/** One line per call, then the totals and the count of each rating. */
export function reportLines(r: DryRunReport): string[] {
  return [
    ...r.lines.map((l) =>
      [
        l.task ?? "-",
        l.rating,
        quoted(l.quote),
        quoted(l.lesson),
        money(l.costUsd),
      ].join("  "),
    ),
    `calls ${r.lines.length}  total ${money(r.totalCostUsd)}  mean ${money(r.meanCostUsd)}`,
    `ratings good ${r.ratings.good}  mixed ${r.ratings.mixed}  bad ${r.ratings.bad}  none ${r.ratings.none}  unread ${r.ratings.unread}`,
  ];
}

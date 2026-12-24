// Rows the label tests start from: tasks, ratings and judge verdicts written
// straight into the tables, and task ids picked by their split.
import type Database from "better-sqlite3";
import { splitOf } from "../../../src/features/evals/domain/judge.ts";
import type { EvalsStore } from "../../../src/features/evals/ports/store.ts";

export const SHA = "abcdef1234567890abcdef1234567890abcdef12";
export const MODEL = "groq-oss";

/** `n` task ids that fall in `split`, the same ones on every call. */
export function idsIn(split: "train" | "dev" | "test", n: number): string[] {
  const ids: string[] = [];
  for (let i = 0; ids.length < n; i++) {
    if (splitOf(`t_${i}`) === split) ids.push(`t_${i}`);
  }
  return ids;
}

export function seedTask(
  db: Database.Database,
  id: string,
  o: { agent?: string; by?: string; created?: string } = {},
): void {
  db.prepare(
    `INSERT INTO tasks (id, agent, requested_by, thread, input, state, cost_usd,
                        created_at, updated_at)
     VALUES (@id, @agent, @by, @thread, 'do it', 'completed', 0, @at, @at)`,
  ).run({
    id,
    agent: o.agent ?? "builder",
    by: o.by ?? "human",
    thread: `th_${id}`,
    at: o.created ?? "2026-12-19T08:00:00.000Z",
  });
}

let feedbackSeq = 0;

export function rate(
  db: Database.Database,
  taskId: string,
  by: string,
  rating: "good" | "mixed" | "bad",
  at = "2026-12-19T09:00:00.000Z",
  source: "user" | "model" | "agent" | "reaction" = "user",
): void {
  db.prepare(
    `INSERT INTO feedback (id, task_id, agent, given_by, source, rating,
                           categories_json, status, actions_json, created_at, updated_at)
     VALUES (?, ?, 'builder', ?, ?, ?, '[]', 'noted', '[]', ?, ?)`,
  ).run(`fb_${feedbackSeq++}`, taskId, by, source, rating, at, at);
}

let resultSeq = 0;

export function judge(
  store: EvalsStore,
  taskId: string,
  verdict: "pass" | "fail" | "unknown",
  o: {
    rubric?: string;
    sha?: string;
    model?: string;
    at?: string;
    reason?: string;
  } = {},
): void {
  const rubric = o.rubric ?? "overall";
  store.addResult({
    id: `er_${resultSeq++}`,
    runId: null,
    caseId: "real",
    trial: 0,
    taskId,
    dimension: rubric,
    verdict,
    value: null,
    grader: `judge:${rubric}@${o.sha ?? SHA}`,
    reason: o.reason ?? "because",
    createdAt: o.at ?? "2026-12-19T10:00:00.000Z",
    judgeModel: o.model ?? MODEL,
    resultHash: "0123456789abcdef",
  });
}

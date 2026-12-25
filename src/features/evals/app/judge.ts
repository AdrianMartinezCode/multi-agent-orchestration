// The judge grader (ADR 0162 §5): one rubric on one finished task. The judge is
// a task to `eval-judge` made through the runner's `EvalTasks` port, so the
// gate, audit and trace record the call and its budget caps it. A verdict seen
// before for the same rubric version, judge model, task and result is copied
// from `eval_results` and costs nothing. Only pass and fail are reused: an
// `unknown` is the record of a failure, and the next judging tries again.
import type { Grade } from "../domain/grade.ts";
import { judgeInput, parseVerdict, resultHash } from "../domain/judge.ts";
import type { EvalJudge, EvalTasks } from "../ports/runner.ts";
import type { EvalsStore } from "../ports/store.ts";

/** The agent that judges, and the most one judge call may spend. */
export const JUDGE_TARGET = "eval-judge";
export const JUDGE_BUDGET_USD = 0.35;
/** How long a judge task may run before the runner cancels it. */
export const DEFAULT_JUDGE_TIMEOUT_MS = 5 * 60 * 1000;

const FINAL = ["completed", "failed", "canceled"];

export type JudgeDeps = {
  store: Pick<EvalsStore, "cachedVerdict">;
  tasks: Pick<EvalTasks, "create" | "waitFinal" | "cancel">;
  judge: EvalJudge;
  judgeTimeoutMs?: number;
};

export type JudgeRequest = {
  /** The task whose result is judged. */
  taskId: string;
  result: string | null;
  /** The rubric's name. */
  rubric: string;
  /** The dimension the grade is written under. */
  dim: string;
  /** `evals:<run>` or `evals:judge`. */
  requestedBy: string;
  /** What may still be spent, so the judge task never goes over a run's budget. */
  leftUsd?: number;
};

export type JudgeGrade = Grade & {
  cached: boolean;
  costUsd: number;
  /** A judge task was made for this grade, however it ended. */
  created: boolean;
  /** The keys of the cache, null when no judge answered or could be asked. */
  judgeModel: string | null;
  resultHash: string | null;
};

export async function judgeItem(
  deps: JudgeDeps,
  req: JudgeRequest,
): Promise<JudgeGrade> {
  const { judge } = deps;
  const rubric = judge.rubric(req.rubric);
  const base = { dim: req.dim, cached: false, costUsd: 0, created: false };
  if (!rubric) {
    return {
      ...base,
      grader: `judge:${req.rubric}`,
      verdict: "unknown",
      reason: `no rubric ${req.rubric}`,
      judgeModel: null,
      resultHash: null,
    };
  }
  const grader = `judge:${rubric.name}@${rubric.sha}`;
  const model = judge.model();
  const hash = resultHash(req.result);
  const keys = { ...base, grader, judgeModel: model, resultHash: hash };

  const hit = deps.store.cachedVerdict(grader, req.taskId, model, hash);
  if (hit && (hit.verdict === "pass" || hit.verdict === "fail")) {
    return {
      ...keys,
      cached: true,
      verdict: hit.verdict,
      reason: `cached: ${hit.reason ?? ""}`.trimEnd(),
    };
  }

  const budgetUsd = Math.min(JUDGE_BUDGET_USD, req.leftUsd ?? JUDGE_BUDGET_USD);
  if (budgetUsd <= 0) {
    return { ...keys, verdict: "unknown", reason: "run budget spent" };
  }
  // The judge gets the whole item in its input and answers in text (it has no tools).
  const built = judge.item(req.taskId, rubric.name);
  if ("error" in built) {
    return { ...keys, verdict: "unknown", reason: `item: ${built.error}` };
  }
  const made = await deps.tasks.create({
    target: JUDGE_TARGET,
    input: judgeInput(built.item),
    budgetUsd,
    requestedBy: req.requestedBy,
  });
  if ("error" in made) {
    return {
      ...keys,
      verdict: "unknown",
      reason: `judge task: ${made.error}`,
    };
  }
  const snap = await deps.tasks.waitFinal(
    made.id,
    deps.judgeTimeoutMs ?? DEFAULT_JUDGE_TIMEOUT_MS,
  );
  if (!FINAL.includes(snap.state)) await deps.tasks.cancel(made.id);
  const costed = { ...keys, created: true, costUsd: snap.costUsd };
  if (snap.state !== "completed") {
    return {
      ...costed,
      // A run that ends on its budget or an error records no cost, so it is
      // charged its whole budget: the caps must not be passed unseen.
      costUsd: Math.max(snap.costUsd, budgetUsd),
      verdict: "unknown",
      reason: `judge task ${made.id} ${snap.state}`,
    };
  }
  const parsed = parseVerdict(snap.result ?? "");
  return { ...costed, verdict: parsed.verdict, reason: parsed.reasoning };
}

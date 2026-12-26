// The facts a scorecard counts (ADR 0162 §2), read from the core tables and
// `eval_results`. Same shape as the metrics roll-up
// (src/adapters/sqlite/queries/metrics-facts.ts): `turns t JOIN messages m`
// and `@since IS NULL OR ...` filters. What the numbers mean is decided in
// app/scorecard.ts; this file only selects and counts.
import type Database from "better-sqlite3";
import { SqliteGateQueries } from "../../../adapters/sqlite/gate-queries.ts";
import { isHumanLabel } from "../domain/calibration.ts";
import { splitOf, type TrajectoryStep } from "../domain/judge.ts";
import { stepArgs } from "../domain/step-args.ts";
import type {
  EvalsStore,
  FactRating,
  FindingRecord,
  JudgedItem,
  LabelEvidence,
  LabelJob,
  LabellingSettings,
  LabelRecord,
  ProposalOutcome,
  ProposalRecord,
  ProposalStatus,
  RealJudgeRow,
  ReportClose,
  ReportKind,
  ReportRecord,
  ReportSeverity,
  ReportStatus,
  ReportVerdict,
  ResolvedLabel,
  ResultRecord,
  RunRecord,
  RunWait,
  SampleCandidate,
  SampledGrade,
  ScorecardFact,
  ScorecardScope,
  TaskCounts,
} from "../ports/store.ts";

/** The most decisions of one task a judge item reads; `trimItem` cuts it further. */
const TRAJECTORY_LIMIT = 2000;

// The tasks of eval trials: those requested by an eval run, which is there
// while the trial is still running, and everything below them. A trial that
// ended is also named by `eval_results`, except the rows the weekly sample
// writes for real tasks (case `real`): a judged real task is still scored.
const EVAL_TASKS = `
  eval_tasks(id) AS (
    SELECT id FROM tasks WHERE requested_by LIKE 'evals:%'
    UNION
    SELECT task_id FROM eval_results WHERE case_id <> 'real'
    UNION
    SELECT k.id FROM eval_tasks e JOIN tasks k ON k.parent_task_id = e.id
  )`;

// The scored tasks. An agent's are the tasks it was given. A team's are the
// roots of its trees: tasks of the team whose parent has no task or belongs to
// another team. A task of an eval trial is not scored.
const ROOTS = `
  roots(id) AS (
    SELECT t.id FROM tasks t
    WHERE (@since IS NULL OR t.created_at >= @since)
      AND t.id NOT IN (SELECT id FROM eval_tasks)
      AND CASE WHEN @team = 1
            THEN t.team = @id
                 AND NOT EXISTS (SELECT 1 FROM tasks p
                                 WHERE p.id = t.parent_task_id AND p.team IS t.team)
            ELSE t.agent = @id
          END
  )`;

// Each root with its descendants and their depth.
const TREE = `
  tree(unit, task_id, depth) AS (
    SELECT id, id, 0 FROM roots
    UNION ALL
    SELECT tree.unit, k.id, tree.depth + 1
    FROM tree JOIN tasks k ON k.parent_task_id = tree.task_id
  )`;

// The tasks a unit's policy and effort are counted over: the task itself for
// an agent, the whole tree for a team.
const MEMBERS = `
  mem(unit, task_id) AS (
    SELECT unit, task_id FROM tree WHERE @team = 1 OR task_id = unit
  )`;

// Per root: tree size, depths and distinct agents.
const SHAPE = `
  shape(unit, size, depth_sum, max_depth, agents) AS (
    SELECT tree.unit, count(*), sum(tree.depth), max(tree.depth), count(DISTINCT k.agent)
    FROM tree JOIN tasks k ON k.id = tree.task_id GROUP BY tree.unit
  )`;

// The checker after a maker's first task under a parent: the earliest task of a
// verifier or reviewer created after it, in that parent. Teams do not use it.
const CHECKS = `
  checks(task_id, check_id) AS (
    SELECT t.id,
           (SELECT s.id FROM tasks s
            WHERE s.parent_task_id = t.parent_task_id
              AND s.agent IN ('verifier', 'reviewer')
              AND (s.created_at, s.rowid) > (t.created_at, t.rowid)
            ORDER BY s.created_at, s.rowid LIMIT 1)
    FROM tasks t
    WHERE @team = 0 AND t.id IN (SELECT id FROM roots)
      AND t.parent_task_id IS NOT NULL
      AND t.agent NOT IN ('verifier', 'reviewer')
      AND NOT EXISTS (SELECT 1 FROM tasks e
                      WHERE e.parent_task_id = t.parent_task_id AND e.agent = t.agent
                        AND (e.created_at, e.rowid) < (t.created_at, t.rowid))
  )`;

// A count over the unit's member tasks, from `FROM mem` joined to its task `mt`.
const OVER_MEMBERS = (select: string, join: string) =>
  `(SELECT ${select} FROM mem JOIN tasks mt ON mt.id = mem.task_id ${join} WHERE mem.unit = u.id)`;

const EVENTS = (type: string) =>
  OVER_MEMBERS(
    "count(*)",
    `JOIN task_events e ON e.task_id = mt.id AND e.type = '${type}'`,
  );

const TURNS = `JOIN messages m ON m.thread = mt.thread
               JOIN turns tu ON tu.message_id = m.id AND tu.agent = mt.agent`;

// Every tool call of a turn is a turn_steps row; turns.tool_calls_json holds only
// the bus calls. One correlated count per turn, so the turn rows are not fanned out.
const TOOL_CALLS = `coalesce(sum((SELECT count(*) FROM turn_steps st
                                   WHERE st.message_id = tu.message_id
                                     AND st.kind = 'tool_call')), 0)`;

// The eval tasks a caller already listed with `evalTaskIds`, as a JSON array.
const GIVEN_EVAL_TASKS = `
  eval_tasks(id) AS (SELECT value FROM json_each(@evalTasks))`;

const factsSql = (evalTasks: string) => `
WITH RECURSIVE ${evalTasks}, ${ROOTS}, ${TREE}, ${MEMBERS}, ${SHAPE}, ${CHECKS}
SELECT u.id, u.agent, u.state, u.created_at, u.updated_at, u.cost_usd,
       (SELECT f.rating FROM feedback f WHERE f.task_id = u.id
          AND f.source <> 'reaction'
        ORDER BY (f.given_by = u.requested_by) DESC, f.updated_at DESC, f.rowid DESC
        LIMIT 1) AS rating,
       (SELECT f.rating FROM feedback f WHERE f.task_id = u.id
          AND f.source = 'reaction'
          AND NOT EXISTS (SELECT 1 FROM feedback e WHERE e.task_id = u.id
                          AND e.source <> 'reaction')
        ORDER BY f.updated_at DESC, f.rowid DESC
        LIMIT 1) AS auto_rating,
       c.state AS check_state, c.result AS check_result,
       ck.check_id IS NOT NULL AND c.id IS NOT NULL AS checked,
       ${OVER_MEMBERS(
         "count(*)",
         `JOIN messages m ON m.thread = mt.thread
          JOIN audit a ON a.message_id = m.id AND a.agent = mt.agent AND a.decision = 'deny'`,
       )} AS denials,
       ${EVENTS("run.timeout")} AS timeouts,
       ${EVENTS("run.stalled")} AS stalls,
       ${OVER_MEMBERS(
         "count(*)",
         "JOIN messages m ON m.thread = mt.thread AND m.to_agent = mt.agent AND m.attempts > 1",
       )} AS retries,
       ${OVER_MEMBERS("count(*)", TURNS)} AS turns,
       ${OVER_MEMBERS(TOOL_CALLS, TURNS)} AS tool_calls,
       s.size AS tree_size, s.depth_sum, s.max_depth, s.size - s.agents AS rework,
       (SELECT count(*) FROM questions q WHERE q.thread IN
         (SELECT k.thread FROM tree JOIN tasks k ON k.id = tree.task_id
          WHERE tree.unit = u.id)) AS questions,
       (SELECT count(*) FROM approvals p WHERE p.thread IN
         (SELECT k.thread FROM tree JOIN tasks k ON k.id = tree.task_id
          WHERE tree.unit = u.id)) AS approvals
FROM tasks u
JOIN roots r ON r.id = u.id
JOIN shape s ON s.unit = u.id
LEFT JOIN checks ck ON ck.task_id = u.id
LEFT JOIN tasks c ON c.id = ck.check_id AND c.state IN ('completed', 'failed', 'canceled')
ORDER BY u.created_at, u.rowid`;

// Exported so a test can read its query plan.
export const SCORECARD_FACTS_SQL = factsSql(EVAL_TASKS);
const FACTS_GIVEN_EVAL_TASKS_SQL = factsSql(GIVEN_EVAL_TASKS);

type Row = {
  id: string;
  agent: string;
  state: string;
  created_at: string;
  updated_at: string;
  cost_usd: number;
  rating: FactRating | null;
  auto_rating: FactRating | null;
  check_state: string | null;
  check_result: string | null;
  checked: number;
  denials: number;
  timeouts: number;
  stalls: number;
  retries: number;
  turns: number;
  tool_calls: number;
  tree_size: number;
  depth_sum: number;
  max_depth: number;
  rework: number;
  questions: number;
  approvals: number;
};

// The counts of one trial's task, or of its tree: the same events and
// audit rows the scorecard counts (SQL above), for one task.
const COUNTS = `
WITH RECURSIVE tree(task_id) AS (
  SELECT id FROM tasks WHERE id = @id
  UNION ALL
  SELECT k.id FROM tree JOIN tasks k ON k.parent_task_id = tree.task_id
  WHERE @tree = 1
),
mem AS (SELECT t.id, t.thread, t.agent FROM tasks t JOIN tree ON tree.task_id = t.id)
SELECT
  (SELECT count(*) FROM mem
     JOIN messages m ON m.thread = mem.thread
     JOIN audit a ON a.message_id = m.id AND a.agent = mem.agent
                 AND a.decision = 'deny') AS denials,
  (SELECT count(*) FROM mem JOIN task_events e
     ON e.task_id = mem.id AND e.type = 'run.timeout') AS timeouts,
  (SELECT count(*) FROM mem JOIN task_events e
     ON e.task_id = mem.id AND e.type = 'run.stalled') AS stalls,
  (SELECT count(*) FROM mem JOIN messages m
     ON m.thread = mem.thread AND m.to_agent = mem.agent AND m.attempts > 1) AS retries,
  (SELECT count(*) FROM mem
     JOIN messages m ON m.thread = mem.thread
     JOIN turns tu ON tu.message_id = m.id AND tu.agent = mem.agent) AS turns,
  (SELECT count(*) FROM questions q WHERE q.thread IN (SELECT thread FROM mem)) AS questions`;

type RunRow = {
  id: string;
  target: string;
  suite: string;
  kind: "regression" | "capability";
  git_sha: string | null;
  dirty: number;
  trials: number;
  status: string;
  cost_usd: number;
  created_by: string;
  started_at: string;
  ended_at: string | null;
  pid: number | null;
  host: string | null;
  conclusions: string | null;
  ref: string | null;
  tree: string | null;
};

type ResultRow = {
  id: string;
  run_id: string | null;
  case_id: string;
  trial: number;
  task_id: string;
  dimension: string;
  verdict: "pass" | "fail" | "unknown";
  value: number | null;
  grader: string;
  reason: string | null;
  created_at: string;
  judge_model: string | null;
  result_hash: string | null;
};

// A task's rating, the one the scorecard reads (SQL above): the requester's,
// else the latest, among the feedback rows `where` keeps. `t` is the task; the row
// is the feedback chosen for it.
const ratingOf = (where: string) => `
  (SELECT f.id FROM feedback f WHERE f.task_id = t.id AND ${where}
   ORDER BY (f.given_by = t.requested_by) DESC, f.updated_at DESC, f.rowid DESC
   LIMIT 1)`;

type LabelRow = {
  task_id: string;
  rubric: string;
  verdict: "pass" | "fail";
  by: string;
  at: string;
  rubric_sha: string | null;
  model: string | null;
};

type JobRow = {
  id: string;
  task_id: string;
  rubric: string;
  rubric_sha: string;
  attempt: number;
  label_task_id: string;
  state: LabelJob["state"];
  verdict: LabelJob["verdict"];
  rationale: string | null;
  evidence: string | null;
  error: string | null;
  model: string | null;
  created_at: string;
  ended_at: string | null;
};

type SettingsRow = {
  enabled: number;
  max_running: number;
  daily_usd: number;
  task_usd: number;
};

const toJob = (r: JobRow): LabelJob => ({
  id: r.id,
  taskId: r.task_id,
  rubric: r.rubric,
  rubricSha: r.rubric_sha,
  attempt: r.attempt,
  labelTaskId: r.label_task_id,
  state: r.state,
  verdict: r.verdict,
  rationale: r.rationale,
  evidence: r.evidence ? (JSON.parse(r.evidence) as LabelEvidence[]) : [],
  error: r.error,
  model: r.model,
  createdAt: r.created_at,
  endedAt: r.ended_at,
});

const toSettings = (r: SettingsRow): LabellingSettings => ({
  enabled: r.enabled === 1,
  maxRunning: r.max_running,
  dailyUsd: r.daily_usd,
  taskUsd: r.task_usd,
});

type JudgeRow = {
  task_id: string;
  agent: string;
  grader: string;
  verdict: "pass" | "fail" | "unknown";
  reason: string | null;
  created_at: string;
  judge_model: string | null;
};

const toResult = (r: ResultRow): ResultRecord => ({
  id: r.id,
  runId: r.run_id,
  caseId: r.case_id,
  trial: r.trial,
  taskId: r.task_id,
  dimension: r.dimension,
  verdict: r.verdict,
  value: r.value,
  grader: r.grader,
  reason: r.reason,
  createdAt: r.created_at,
  judgeModel: r.judge_model,
  resultHash: r.result_hash,
});

const toRun = (r: RunRow): RunRecord => ({
  id: r.id,
  target: r.target,
  suite: r.suite,
  kind: r.kind,
  gitSha: r.git_sha,
  dirty: r.dirty === 1,
  trials: r.trials,
  status: r.status,
  costUsd: r.cost_usd,
  createdBy: r.created_by,
  startedAt: r.started_at,
  endedAt: r.ended_at,
  pid: r.pid,
  host: r.host,
  ...(r.conclusions !== null && { conclusions: r.conclusions }),
  ...(r.ref !== null && { ref: r.ref }),
  ...(r.tree !== null && { tree: r.tree }),
});

type FindingRow = {
  id: string;
  task_id: string;
  target: string;
  label: string;
  note: string | null;
  by: string;
  at: string;
};

type ProposalRow = {
  id: string;
  target: string;
  findings_json: string;
  change: string;
  evidence_json: string;
  status: ProposalStatus;
  task_id: string | null;
  before_run: string | null;
  after_run: string | null;
  outcome: string | null;
  created_at: string;
  updated_at: string;
};

const toProposal = (r: ProposalRow): ProposalRecord => ({
  id: r.id,
  target: r.target,
  findings: JSON.parse(r.findings_json) as string[],
  change: r.change,
  evidence: JSON.parse(r.evidence_json) as string[],
  status: r.status,
  taskId: r.task_id,
  beforeRun: r.before_run,
  afterRun: r.after_run,
  outcome: r.outcome,
  createdAt: r.created_at,
  updatedAt: r.updated_at,
});

type ReportRow = {
  id: string;
  target: string;
  task_ids_json: string;
  kind: ReportKind;
  what: string;
  expected: string | null;
  reporter: string;
  signal: string | null;
  from_task: string | null;
  reply_thread: string | null;
  status: ReportStatus;
  investigation_task: string | null;
  verdict: ReportVerdict | null;
  severity: ReportSeverity | null;
  summary: string | null;
  created_at: string;
  closed_at: string | null;
};

const toReport = (r: ReportRow): ReportRecord => ({
  id: r.id,
  target: r.target,
  tasks: JSON.parse(r.task_ids_json) as string[],
  kind: r.kind,
  what: r.what,
  expected: r.expected,
  reporter: r.reporter,
  signal: r.signal,
  fromTask: r.from_task,
  replyThread: r.reply_thread,
  status: r.status,
  investigationTask: r.investigation_task,
  verdict: r.verdict,
  severity: r.severity,
  summary: r.summary,
  createdAt: r.created_at,
  closedAt: r.closed_at,
});

export class SqliteEvals implements EvalsStore {
  constructor(private readonly db: Database.Database) {}

  createRun(r: RunRecord): void {
    this.db
      .prepare(
        `INSERT INTO eval_runs (id, target, suite, kind, git_sha, dirty, trials, status,
                                cost_usd, created_by, started_at, ended_at, pid, host,
                                ref, tree)
         VALUES (@id, @target, @suite, @kind, @gitSha, @dirty, @trials, @status,
                 @costUsd, @createdBy, @startedAt, @endedAt, @pid, @host,
                 @ref, @tree)`,
      )
      .run({
        ...r,
        dirty: r.dirty ? 1 : 0,
        ref: r.ref ?? null,
        tree: r.tree ?? null,
      });
  }

  finishRun(
    id: string,
    end: { status: string; costUsd: number; endedAt: string },
  ): void {
    this.db
      .prepare(
        `UPDATE eval_runs SET status = @status, cost_usd = @costUsd, ended_at = @endedAt
         WHERE id = @id`,
      )
      .run({ id, ...end });
  }

  runningRuns(): RunRecord[] {
    return (
      this.db
        .prepare(
          "SELECT * FROM eval_runs WHERE status = 'running' ORDER BY started_at, rowid",
        )
        .all() as RunRow[]
    ).map(toRun);
  }

  interruptRun(id: string, endedAt: string): void {
    this.db
      .prepare(
        "UPDATE eval_runs SET status = 'interrupted', ended_at = ? WHERE id = ? AND status = 'running'",
      )
      .run(endedAt, id);
  }

  getRun(id: string): RunRecord | null {
    const r = this.db.prepare("SELECT * FROM eval_runs WHERE id = ?").get(id) as
      | RunRow
      | undefined;
    return r ? toRun(r) : null;
  }

  addRunWait(wait: RunWait): void {
    this.db
      .prepare(
        "INSERT INTO eval_run_waits (run_id, thread, agent) VALUES (@runId, @thread, @agent)",
      )
      .run(wait);
  }

  takeRunWait(runId: string): RunWait | null {
    return (
      (this.db
        .prepare(
          "DELETE FROM eval_run_waits WHERE run_id = ? RETURNING run_id AS runId, thread, agent",
        )
        .get(runId) as RunWait | undefined) ?? null
    );
  }

  runWaits(thread?: string): RunWait[] {
    return this.db
      .prepare(
        `SELECT run_id AS runId, thread, agent FROM eval_run_waits
         WHERE @thread IS NULL OR thread = @thread ORDER BY rowid`,
      )
      .all({ thread: thread ?? null }) as RunWait[];
  }

  listRuns(target?: string): RunRecord[] {
    return (
      this.db
        .prepare(
          `SELECT * FROM eval_runs WHERE @target IS NULL OR target = @target
           ORDER BY started_at DESC, rowid DESC`,
        )
        .all({ target: target ?? null }) as RunRow[]
    ).map(toRun);
  }

  addResult(r: ResultRecord): void {
    this.db
      .prepare(
        `INSERT INTO eval_results (id, run_id, case_id, trial, task_id, dimension,
                                   verdict, value, grader, reason, created_at,
                                   judge_model, result_hash)
         VALUES (@id, @runId, @caseId, @trial, @taskId, @dimension,
                 @verdict, @value, @grader, @reason, @createdAt,
                 @judgeModel, @resultHash)`,
      )
      .run(r);
  }

  cachedVerdict(
    grader: string,
    taskId: string,
    judgeModel: string,
    resultHash: string,
  ): ResultRecord | null {
    const row = this.db
      .prepare(
        `SELECT * FROM eval_results
         WHERE task_id = @taskId AND grader = @grader AND judge_model = @judgeModel
           AND result_hash = @resultHash AND verdict IN ('pass', 'fail')
         ORDER BY created_at DESC, rowid DESC LIMIT 1`,
      )
      .get({ grader, taskId, judgeModel, resultHash }) as ResultRow | undefined;
    return row ? toResult(row) : null;
  }

  results(runId: string): ResultRecord[] {
    const rows = this.db
      .prepare(
        `SELECT * FROM eval_results WHERE run_id = ?
         ORDER BY case_id, trial, rowid`,
      )
      .all(runId) as ResultRow[];
    return rows.map(toResult);
  }

  taskCounts(taskId: string, tree: boolean): TaskCounts {
    return this.db
      .prepare(COUNTS)
      .get({ id: taskId, tree: tree ? 1 : 0 }) as TaskCounts;
  }

  evalTaskIds(): string[] {
    return this.db
      .prepare(`WITH RECURSIVE ${EVAL_TASKS} SELECT id FROM eval_tasks`)
      .pluck()
      .all() as string[];
  }

  scorecardFacts(
    scope: ScorecardScope,
    since?: string,
    evalTasks?: readonly string[],
  ): ScorecardFact[] {
    const sql = evalTasks ? FACTS_GIVEN_EVAL_TASKS_SQL : SCORECARD_FACTS_SQL;
    const rows = this.db.prepare(sql).all({
      id: scope.id,
      team: scope.kind === "team" ? 1 : 0,
      since: since ?? null,
      ...(evalTasks && { evalTasks: JSON.stringify(evalTasks) }),
    }) as Row[];
    return rows.map((r) => ({
      id: r.id,
      agent: r.agent,
      state: r.state,
      createdAt: r.created_at,
      updatedAt: r.updated_at,
      costUsd: r.cost_usd,
      rating: r.rating,
      autoRating: r.auto_rating,
      check:
        r.checked === 1 && r.check_state !== null
          ? { state: r.check_state, result: r.check_result }
          : null,
      denials: r.denials,
      timeouts: r.timeouts,
      stalls: r.stalls,
      retries: r.retries,
      turns: r.turns,
      toolCalls: r.tool_calls,
      treeSize: r.tree_size,
      depthSum: r.depth_sum,
      maxDepth: r.max_depth,
      rework: r.rework,
      questions: r.questions,
      approvals: r.approvals,
    }));
  }

  sampleTasks(since: string, target?: string): SampleCandidate[] {
    const rows = this.db
      .prepare(
        `SELECT t.id, t.agent, t.team, t.created_at, t.requested_by, t.result,
                EXISTS (SELECT 1 FROM feedback f WHERE f.task_id = t.id) AS rated
         FROM tasks t
         WHERE t.state = 'completed' AND t.created_at >= @since
           AND t.requested_by NOT LIKE 'evals:%' AND t.agent <> 'eval-judge'
           AND (@target IS NULL
                OR (CASE WHEN @team = 1 THEN t.team = @id ELSE t.agent = @id END))
         ORDER BY t.created_at, t.rowid`,
      )
      .all({
        since,
        target: target ?? null,
        team: target?.startsWith("team:") ? 1 : 0,
        id: target?.startsWith("team:") ? target.slice(5) : (target ?? null),
      }) as {
      id: string;
      agent: string;
      team: string | null;
      created_at: string;
      requested_by: string;
      result: string | null;
      rated: number;
    }[];
    return rows.map((r) => ({
      id: r.id,
      agent: r.agent,
      team: r.team,
      createdAt: r.created_at,
      requestedBy: r.requested_by,
      result: r.result,
      rated: r.rated === 1,
    }));
  }

  realJudgeRows(): RealJudgeRow[] {
    return this.db
      .prepare(
        `SELECT task_id AS taskId, dimension, grader, verdict FROM eval_results
         WHERE run_id IS NULL AND grader LIKE 'judge:%'
         ORDER BY created_at, rowid`,
      )
      .all() as RealJudgeRow[];
  }

  sampledGrades(scope: ScorecardScope, since?: string): SampledGrade[] {
    const rows = this.db
      .prepare(
        `SELECT r.task_id, t.created_at AS task_created_at, r.dimension, r.grader,
                r.judge_model, r.verdict
         FROM eval_results r JOIN tasks t ON t.id = r.task_id
         WHERE r.run_id IS NULL AND r.grader LIKE 'judge:%'
           AND r.verdict IN ('pass', 'fail')
           AND (@since IS NULL OR t.created_at >= @since)
           AND CASE WHEN @team = 1 THEN t.team = @id ELSE t.agent = @id END
         ORDER BY r.created_at, r.rowid`,
      )
      .all({
        id: scope.id,
        team: scope.kind === "team" ? 1 : 0,
        since: since ?? null,
      }) as {
      task_id: string;
      task_created_at: string;
      dimension: string;
      grader: string;
      judge_model: string | null;
      verdict: SampledGrade["verdict"];
    }[];
    // A later row replaces an earlier one of the same task and dimension, so a
    // task judged again counts once.
    const latest = new Map<string, SampledGrade>();
    for (const r of rows) {
      latest.set([r.task_id, r.dimension].join("\0"), {
        taskId: r.task_id,
        taskCreatedAt: r.task_created_at,
        dimension: r.dimension,
        grader: r.grader,
        judgeModel: r.judge_model ?? "",
        verdict: r.verdict,
      });
    }
    return [...latest.values()];
  }

  addLabel(l: LabelRecord): void {
    this.db
      .prepare(
        `INSERT INTO eval_labels (id, task_id, rubric, verdict, by, split, at, rubric_sha, model)
         VALUES (@id, @taskId, @rubric, @verdict, @by, @split, @at, @rubricSha, @model)
         ON CONFLICT (task_id, rubric, by) DO UPDATE
           SET verdict = excluded.verdict, split = excluded.split, at = excluded.at,
               rubric_sha = excluded.rubric_sha, model = excluded.model`,
      )
      .run({ ...l, rubricSha: l.rubricSha ?? null, model: l.model ?? null });
  }

  labellingSettings(): LabellingSettings {
    return toSettings(
      this.db
        .prepare(
          "SELECT enabled, max_running, daily_usd, task_usd FROM eval_labelling WHERE id = 1",
        )
        .get() as SettingsRow,
    );
  }

  setLabellingSettings(patch: Partial<LabellingSettings>): LabellingSettings {
    this.db
      .prepare(
        `UPDATE eval_labelling SET
           enabled = coalesce(@enabled, enabled),
           max_running = coalesce(@maxRunning, max_running),
           daily_usd = coalesce(@dailyUsd, daily_usd),
           task_usd = coalesce(@taskUsd, task_usd)
         WHERE id = 1`,
      )
      .run({
        enabled: patch.enabled === undefined ? null : patch.enabled ? 1 : 0,
        maxRunning: patch.maxRunning ?? null,
        dailyUsd: patch.dailyUsd ?? null,
        taskUsd: patch.taskUsd ?? null,
      });
    return this.labellingSettings();
  }

  labelJobs(): LabelJob[] {
    return (
      this.db
        .prepare("SELECT * FROM eval_label_jobs ORDER BY created_at, rowid")
        .all() as JobRow[]
    ).map(toJob);
  }

  insertLabelJob(j: LabelJob): void {
    this.db
      .prepare(
        `INSERT INTO eval_label_jobs (id, task_id, rubric, rubric_sha, attempt, label_task_id,
           state, verdict, rationale, evidence, error, model, created_at, ended_at)
         VALUES (@id, @taskId, @rubric, @rubricSha, @attempt, @labelTaskId,
           @state, @verdict, @rationale, @evidence, @error, @model, @createdAt, @endedAt)`,
      )
      .run({ ...j, evidence: JSON.stringify(j.evidence) });
  }

  updateLabelJob(
    id: string,
    patch: Parameters<EvalsStore["updateLabelJob"]>[1],
  ): void {
    const has = (k: keyof typeof patch): number => (k in patch ? 1 : 0);
    this.db
      .prepare(
        `UPDATE eval_label_jobs SET
           state = CASE WHEN @hasState THEN @state ELSE state END,
           verdict = CASE WHEN @hasVerdict THEN @verdict ELSE verdict END,
           rationale = CASE WHEN @hasRationale THEN @rationale ELSE rationale END,
           evidence = CASE WHEN @hasEvidence THEN @evidence ELSE evidence END,
           error = CASE WHEN @hasError THEN @error ELSE error END,
           model = CASE WHEN @hasModel THEN @model ELSE model END,
           ended_at = CASE WHEN @hasEndedAt THEN @endedAt ELSE ended_at END
         WHERE id = @id`,
      )
      .run({
        id,
        hasState: has("state"),
        state: patch.state ?? null,
        hasVerdict: has("verdict"),
        verdict: patch.verdict ?? null,
        hasRationale: has("rationale"),
        rationale: patch.rationale ?? null,
        hasEvidence: has("evidence"),
        evidence: patch.evidence ? JSON.stringify(patch.evidence) : null,
        hasError: has("error"),
        error: patch.error ?? null,
        hasModel: has("model"),
        model: patch.model ?? null,
        hasEndedAt: has("endedAt"),
        endedAt: patch.endedAt ?? null,
      });
  }

  labelJobByTask(labelTaskId: string): LabelJob | null {
    const row = this.db
      .prepare("SELECT * FROM eval_label_jobs WHERE label_task_id = ?")
      .get(labelTaskId) as JobRow | undefined;
    return row ? toJob(row) : null;
  }

  labellingSpend(sinceIso: string): number {
    // A task that failed or was canceled may have recorded no cost, so it
    // counts its budget at least (ADR 0185).
    const row = this.db
      .prepare(
        `SELECT coalesce(SUM(CASE WHEN state IN ('failed', 'canceled')
                  THEN max(cost_usd, coalesce(budget_usd, 0))
                  ELSE cost_usd END), 0) AS spent FROM tasks
         WHERE requested_by = 'evals:label' AND created_at >= ?`,
      )
      .get(sinceIso) as { spent: number };
    return row.spent;
  }

  labels(rubric?: string): ResolvedLabel[] {
    const rows = this.db
      .prepare(
        `SELECT task_id, rubric, verdict, by, at, rubric_sha, model FROM eval_labels
         WHERE @rubric IS NULL OR rubric = @rubric ORDER BY at, rowid`,
      )
      .all({ rubric: rubric ?? null }) as LabelRow[];
    // Rows come oldest first, so a later one replaces an earlier one unless
    // the earlier one is the human's.
    const resolved = new Map<string, LabelRow>();
    for (const r of rows) {
      const key = `${r.task_id}\0${r.rubric}`;
      if (resolved.get(key)?.by !== "human") resolved.set(key, r);
    }
    const out: ResolvedLabel[] = [...resolved.values()].map((r) => ({
      taskId: r.task_id,
      rubric: r.rubric,
      verdict: r.verdict,
      by: r.by,
      split: splitOf(r.task_id),
      at: r.at,
      ...(r.rubric_sha ? { rubricSha: r.rubric_sha } : {}),
      ...(r.model ? { model: r.model } : {}),
    }));
    if (rubric === undefined || rubric === "overall") {
      const rated = this.db
        .prepare(
          `SELECT t.id AS task_id, f.rating, f.given_by, f.updated_at
           FROM tasks t JOIN feedback f ON f.id = ${ratingOf("f.source = 'user'")}
           WHERE f.rating IN ('good', 'bad')
           ORDER BY f.updated_at, f.rowid`,
        )
        .all() as {
        task_id: string;
        rating: "good" | "bad";
        given_by: string;
        updated_at: string;
      }[];
      const written = new Map(
        out.filter((l) => l.rubric === "overall").map((l) => [l.taskId, l]),
      );
      for (const r of rated) {
        const rating: ResolvedLabel = {
          taskId: r.task_id,
          rubric: "overall",
          verdict: r.rating === "good" ? "pass" : "fail",
          by: `feedback:${r.given_by}`,
          split: splitOf(r.task_id),
          at: r.updated_at,
        };
        const label = written.get(r.task_id);
        if (!label) out.push(rating);
        else if (!isHumanLabel(label.by)) label.rating = rating;
      }
    }
    return out;
  }

  judgedItems(filter: { rubric?: string; taskId?: string }): JudgedItem[] {
    const rows = this.db
      .prepare(
        `SELECT r.task_id, coalesce(t.agent, '') AS agent, r.grader, r.verdict,
                r.reason, r.created_at, r.judge_model
         FROM eval_results r LEFT JOIN tasks t ON t.id = r.task_id
         WHERE r.grader LIKE 'judge:%' AND r.task_id <> ''
           AND (@taskId IS NULL OR r.task_id = @taskId)
         ORDER BY r.created_at, r.rowid`,
      )
      .all({ taskId: filter.taskId ?? null }) as JudgeRow[];
    // A later row replaces an earlier one of the same task, rubric version and model.
    const latest = new Map<string, JudgedItem>();
    for (const r of rows) {
      const grader = r.grader.slice("judge:".length);
      const at = grader.lastIndexOf("@");
      const rubric = at < 0 ? grader : grader.slice(0, at);
      if (filter.rubric !== undefined && rubric !== filter.rubric) continue;
      const item: JudgedItem = {
        taskId: r.task_id,
        agent: r.agent,
        rubric,
        rubricSha: at < 0 ? "" : grader.slice(at + 1),
        judgeModel: r.judge_model ?? "",
        verdict: r.verdict,
        reason: r.reason,
        at: r.created_at,
      };
      latest.set(
        [item.taskId, rubric, item.rubricSha, item.judgeModel].join("\0"),
        item,
      );
    }
    return [...latest.values()].sort((a, b) => a.at.localeCompare(b.at));
  }

  taskRating(taskId: string): FactRating | null {
    const row = this.db
      .prepare(
        `SELECT f.rating FROM tasks t
         JOIN feedback f ON f.id = ${ratingOf("f.source <> 'reaction'")}
         WHERE t.id = ?`,
      )
      .get(taskId) as { rating: FactRating } | undefined;
    return row?.rating ?? null;
  }

  taskExists(taskId: string): boolean {
    return (
      this.db.prepare("SELECT 1 FROM tasks WHERE id = ?").get(taskId) !==
      undefined
    );
  }

  // The Gate view's read (ADR 0153): the audited decisions of the thread, so a
  // judge sees what the gate allowed and denied. The turn checks are not tool calls.
  trajectory(thread: string): TrajectoryStep[] {
    const { rows } = new SqliteGateQueries(this.db).gateDecisions({
      thread,
      limit: TRAJECTORY_LIMIT,
    });
    const argsJson = this.db
      .prepare("SELECT args_json FROM audit WHERE seq = ?")
      .pluck();
    return rows
      .filter((r) => r.kind !== "turn")
      .reverse()
      .map((r) => ({
        tool: r.kind,
        args: stepArgs(argsJson.get(r.id) as string, r.term),
        decision: r.decision,
        rule: r.rule,
      }));
  }

  addFinding(f: FindingRecord): void {
    this.db
      .prepare(
        `INSERT INTO eval_findings (id, task_id, target, label, note, by, at)
         VALUES (@id, @taskId, @target, @label, @note, @by, @at)`,
      )
      .run(f);
  }

  findings(filter: {
    target?: string;
    label?: string;
    since?: string;
    limit?: number;
  }): FindingRecord[] {
    const rows = this.db
      .prepare(
        `SELECT * FROM eval_findings
         WHERE (@target IS NULL OR target = @target)
           AND (@label IS NULL OR label = @label)
           AND (@since IS NULL OR at >= @since)
         ORDER BY at DESC, rowid DESC LIMIT @limit`,
      )
      .all({
        target: filter.target ?? null,
        label: filter.label ?? null,
        since: filter.since ?? null,
        limit: filter.limit ?? -1,
      }) as FindingRow[];
    return rows.map((r) => ({
      id: r.id,
      taskId: r.task_id,
      target: r.target,
      label: r.label,
      note: r.note,
      by: r.by,
      at: r.at,
    }));
  }

  addProposal(p: ProposalRecord): void {
    this.db
      .prepare(
        `INSERT INTO eval_proposals (id, target, findings_json, change, evidence_json,
                                     status, task_id, before_run, after_run, outcome,
                                     created_at, updated_at)
         VALUES (@id, @target, @findings, @change, @evidence, @status, @taskId,
                 @beforeRun, @afterRun, @outcome, @createdAt, @updatedAt)`,
      )
      .run({
        ...p,
        findings: JSON.stringify(p.findings),
        evidence: JSON.stringify(p.evidence),
      });
  }

  getProposal(id: string): ProposalRecord | null {
    const r = this.db
      .prepare("SELECT * FROM eval_proposals WHERE id = ?")
      .get(id) as ProposalRow | undefined;
    return r ? toProposal(r) : null;
  }

  setProposalOutcome(id: string, o: ProposalOutcome): void {
    this.db
      .prepare(
        `UPDATE eval_proposals
         SET status = @status, after_run = @afterRun, outcome = @outcome,
             updated_at = @updatedAt
         WHERE id = @id`,
      )
      .run({ id, ...o });
  }

  listProposals(
    filter: { target?: string; status?: ProposalStatus } = {},
  ): ProposalRecord[] {
    const rows = this.db
      .prepare(
        `SELECT * FROM eval_proposals
         WHERE (@target IS NULL OR target = @target)
           AND (@status IS NULL OR status = @status)
         ORDER BY created_at DESC, rowid DESC`,
      )
      .all({
        target: filter.target ?? null,
        status: filter.status ?? null,
      }) as ProposalRow[];
    return rows.map(toProposal);
  }

  addReport(r: ReportRecord): void {
    this.db
      .prepare(
        `INSERT INTO eval_reports (id, target, task_ids_json, kind, what, expected,
                                   reporter, signal, from_task, reply_thread, status,
                                   investigation_task, verdict, severity, summary,
                                   created_at, closed_at)
         VALUES (@id, @target, @tasks, @kind, @what, @expected, @reporter, @signal,
                 @fromTask, @replyThread, @status, @investigationTask, @verdict,
                 @severity, @summary, @createdAt, @closedAt)`,
      )
      .run({ ...r, tasks: JSON.stringify(r.tasks) });
  }

  getReport(id: string): ReportRecord | null {
    const r = this.db
      .prepare("SELECT * FROM eval_reports WHERE id = ?")
      .get(id) as ReportRow | undefined;
    return r ? toReport(r) : null;
  }

  reports(filter: {
    target?: string;
    status?: ReportStatus;
    reporter?: string;
    limit?: number;
  }): ReportRecord[] {
    const rows = this.db
      .prepare(
        `SELECT * FROM eval_reports
         WHERE (@target IS NULL OR target = @target)
           AND (@status IS NULL OR status = @status)
           AND (@reporter IS NULL OR reporter = @reporter)
         ORDER BY created_at DESC, rowid DESC LIMIT @limit`,
      )
      .all({
        target: filter.target ?? null,
        status: filter.status ?? null,
        reporter: filter.reporter ?? null,
        limit: filter.limit ?? -1,
      }) as ReportRow[];
    return rows.map(toReport);
  }

  reportsSince(target: string, since: string): ReportRecord[] {
    const rows = this.db
      .prepare(
        `SELECT * FROM eval_reports WHERE target = ? AND created_at >= ?
         ORDER BY created_at, rowid`,
      )
      .all(target, since) as ReportRow[];
    return rows.map(toReport);
  }

  reportsFromTask(taskId: string): ReportRecord[] {
    const rows = this.db
      .prepare(
        "SELECT * FROM eval_reports WHERE from_task = ? ORDER BY created_at, rowid",
      )
      .all(taskId) as ReportRow[];
    return rows.map(toReport);
  }

  openInvestigation(target: string): string | null {
    const row = this.db
      .prepare(
        `SELECT r.investigation_task FROM eval_reports r
         LEFT JOIN tasks t ON t.id = r.investigation_task
         WHERE r.target = ? AND r.status = 'investigating'
           AND r.investigation_task IS NOT NULL
           AND (t.state IS NULL OR t.state NOT IN ('completed', 'failed', 'canceled'))
         ORDER BY r.created_at DESC, r.rowid DESC LIMIT 1`,
      )
      .get(target) as { investigation_task: string } | undefined;
    return row?.investigation_task ?? null;
  }

  relinkStale(target: string, taskId: string): string[] {
    const ids = (
      this.db
        .prepare(
          `SELECT r.id FROM eval_reports r
           JOIN tasks t ON t.id = r.investigation_task
           WHERE r.target = ? AND r.status = 'investigating'
             AND t.state IN ('completed', 'failed', 'canceled')
           ORDER BY r.created_at, r.rowid`,
        )
        .all(target) as { id: string }[]
    ).map((r) => r.id);
    this.setInvestigation(ids, taskId);
    return ids;
  }

  setInvestigation(ids: string[], taskId: string): void {
    const set = this.db.prepare(
      `UPDATE eval_reports SET status = 'investigating', investigation_task = ?
       WHERE id = ? AND status <> 'closed'`,
    );
    for (const id of ids) set.run(taskId, id);
  }

  closeReports(id: string, close: ReportClose): string[] {
    const own = this.db
      .prepare("SELECT investigation_task FROM eval_reports WHERE id = ?")
      .get(id) as { investigation_task: string | null } | undefined;
    if (!own) return [];
    const ids = (
      this.db
        .prepare(
          `SELECT id FROM eval_reports
           WHERE status <> 'closed' AND (id = @id
             OR (@task IS NOT NULL AND investigation_task = @task))
           ORDER BY created_at, rowid`,
        )
        .all({ id, task: own.investigation_task }) as { id: string }[]
    ).map((r) => r.id);
    const set = this.db.prepare(
      `UPDATE eval_reports
       SET status = 'closed', verdict = @verdict, severity = @severity,
           summary = @summary, closed_at = @closedAt
       WHERE id = @id`,
    );
    for (const each of ids) set.run({ ...close, id: each });
    return ids;
  }

  signalSeen(signal: string, since: string): boolean {
    return (
      this.db
        .prepare(
          "SELECT 1 FROM eval_reports WHERE signal = ? AND created_at >= ? LIMIT 1",
        )
        .get(signal, since) !== undefined
    );
  }

  rootRequester(taskId: string): string | null {
    const row = this.db
      .prepare(
        `WITH RECURSIVE up(id, parent, requester, depth) AS (
           SELECT id, parent_task_id, requested_by, 0 FROM tasks WHERE id = ?
           UNION ALL
           SELECT t.id, t.parent_task_id, t.requested_by, up.depth + 1
           FROM tasks t JOIN up ON t.id = up.parent
         )
         SELECT requester FROM up ORDER BY depth DESC LIMIT 1`,
      )
      .get(taskId) as { requester: string } | undefined;
    return row?.requester ?? null;
  }

  setConclusions(runId: string, text: string): void {
    this.db
      .prepare("UPDATE eval_runs SET conclusions = ? WHERE id = ?")
      .run(text, runId);
  }

  runCosts(since?: string): { startedAt: string; costUsd: number }[] {
    const rows = this.db
      .prepare(
        `SELECT started_at, cost_usd FROM eval_runs
         WHERE @since IS NULL OR started_at >= @since
         ORDER BY started_at, rowid`,
      )
      .all({ since: since ?? null }) as {
      started_at: string;
      cost_usd: number;
    }[];
    return rows.map((r) => ({ startedAt: r.started_at, costUsd: r.cost_usd }));
  }
}

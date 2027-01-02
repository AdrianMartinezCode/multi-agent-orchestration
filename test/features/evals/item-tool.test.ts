// The judge's one tool, get_eval_item (ADR 0162 §5): "<task_id>:<rubric>" in,
// the item as JSON out (input, result, the task's tool calls with the gate's
// decisions, the rubric text and its sha).
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { openDatabase } from "../../../src/adapters/out/sqlite/schema.ts";
import { SqliteDecisionReader } from "../../../src/adapters/out/sqlite/sqlite-decision.reader.ts";
import type { AgentSpec } from "../../../src/core/agent/domain/model/agent-spec.ts";
import type { FindAgentPort } from "../../../src/core/agent/ports/in/find-agent.port.ts";
import type { FindAgentQuery } from "../../../src/core/agent/queries/find-agent/find-agent.query.ts";
import type { ChainContext } from "../../../src/core/engine/tool-call/interceptor.ts";
import type { FindTaskChainPort } from "../../../src/core/task/ports/in/find-task-chain.port.ts";
import { GET_EVAL_ITEM } from "../../../src/features/evals/adapters/in/turn/item.tools.ts";
import { FsRubricRepository } from "../../../src/features/evals/adapters/out/fs/fs-rubric.repository.ts";
import { sqliteEvalsRepository } from "../../../src/features/evals/adapters/out/sqlite/evals-repositories.ts";
import { parseItemRef } from "../../../src/features/evals/domain/model/eval-item.ts";
import { judgesEvals } from "../../../src/features/evals/domain/model/eval-role.ts";
import type { EvalItem } from "../../../src/features/evals/domain/model/judge.ts";
import { blobSha } from "../../../src/features/evals/domain/model/judge.ts";
import type { EvalsRepository } from "../../../src/features/evals/ports/out/evals.repository.ts";
import { GetEvalItemUseCase } from "../../../src/features/evals/queries/get-eval-item/get-eval-item.use-case.ts";
import type { FeatureAction } from "../../../src/features/types.ts";
import { DEFINITIONS } from "../../definitions.ts";
import { loadSpecs } from "../../support/definitions.ts";

const repo = DEFINITIONS;
const NOW = "2026-12-19T10:00:00.000Z";

type Db = ReturnType<typeof openDatabase>;
let db: Db;
let evals: EvalsRepository;

beforeEach(() => {
  db = openDatabase(":memory:");
  evals = sqliteEvalsRepository(db, new SqliteDecisionReader(db));
});
afterEach(() => db.close());

function task(id: string, agent = "builder", result: string | null = "done") {
  db.prepare(
    `INSERT INTO tasks (id, agent, requested_by, thread, input, state, result,
                        cost_usd, created_at, updated_at)
     VALUES (?, ?, 'human', ?, 'add slugify', 'completed', ?, 0, ?, ?)`,
  ).run(id, agent, `task:${id}`, result, NOW, NOW);
}

let n = 0;
/** One audited tool call of the task's thread: a message in it, then the audit row. */
function call(
  taskId: string,
  kind: string,
  term: string | null,
  decision: string,
  rule: string,
  argsJson = "{}",
) {
  const mid = `m_${n++}`;
  db.prepare(
    `INSERT INTO messages (id, thread, from_agent, to_agent, kind, body, hops,
                           status, attempts, created_at, updated_at)
     VALUES (?, ?, 'human', 'builder', 'task', 'x', 0, 'done', 1, ?, ?)`,
  ).run(mid, `task:${taskId}`, NOW, NOW);
  db.prepare(
    `INSERT INTO audit (agent, action, args_json, decision, rule, message_id,
                        action_term, created_at)
     VALUES ('builder', ?, ?, ?, ?, ?, ?, ?)`,
  ).run(kind, argsJson, decision, rule, mid, term, NOW);
}

/** The context the tool reads: the tasks, the evals store and the definitions root. */
function ctx(): ChainContext {
  const get = (id: string) => {
    const r = db.prepare("SELECT * FROM tasks WHERE id = ?").get(id) as
      | Record<string, string | null>
      | undefined;
    return r
      ? {
          id: r.id,
          agent: r.agent,
          thread: r.thread,
          input: r.input,
          state: r.state,
          ...(r.result !== null && { result: r.result }),
        }
      : null;
  };
  const findAgent = {
    execute: ({ id }: FindAgentQuery) =>
      (id === "eval-labeller-sonnet"
        ? { id, labelsEvals: true }
        : null) as ReturnType<FindAgentPort["execute"]>,
  };
  const getEvalItem = new GetEvalItemUseCase(
    {
      execute: ({ id }) => {
        const task = get(id);
        return (task ? [task] : []) as unknown as ReturnType<
          FindTaskChainPort["execute"]
        >;
      },
    },
    evals.evalTasks,
    new FsRubricRepository(repo),
    findAgent,
  );
  return {
    features: { evals: { judging: { getEvalItem } } },
  } as unknown as ChainContext;
}

const action = (item: string) =>
  ({ kind: "get_eval_item", item }) as unknown as FeatureAction;
const state = {} as never;
const decision = { decision: "allow", rule: "get_eval_item/1" } as const;

describe("trajectory of a task (the gate traces' read)", () => {
  it("given three audited calls, one denied, when read, then three steps oldest first with decision and rule", () => {
    task("t_1");
    call("t_1", "tool:Read", "tool('Read',read('/a',none))", "allow", "r1");
    call(
      "t_1",
      "tool:Bash",
      "tool('Bash',bash(x,x))",
      "deny",
      "bash_allowed/2",
    );
    call("t_1", "send_message", "send(lead)", "allow", "r3");
    call("t_2", "tool:Read", null, "allow", "other-task");
    expect(evals.evalTasks.trajectory("task:t_1")).toEqual([
      {
        tool: "tool:Read",
        args: "tool('Read',read('/a',none))",
        decision: "allow",
        rule: "r1",
      },
      {
        tool: "tool:Bash",
        args: "tool('Bash',bash(x,x))",
        decision: "deny",
        rule: "bash_allowed/2",
      },
      {
        tool: "send_message",
        args: "send(lead)",
        decision: "allow",
        rule: "r3",
      },
    ]);
  });

  it("leaves the turn checks out: they are not tool calls", () => {
    task("t_1");
    call("t_1", "turn", "turn", "allow", "turn_limit/1");
    expect(evals.evalTasks.trajectory("task:t_1")).toEqual([]);
  });

  it("shows the arguments of an old row with no action_term", () => {
    task("t_1");
    const read = '{"file_path":"/repo/a.ts"}';
    const bash = '{"command":"git diff"}';
    call("t_1", "tool:Read", null, "allow", "r1", read);
    call("t_1", "tool:Bash", null, "allow", "r2", bash);
    expect(evals.evalTasks.trajectory("task:t_1").map((s) => s.args)).toEqual([
      read,
      bash,
    ]);
  });

  it("shows a Write's path and size but none of its text", () => {
    task("t_1");
    const content = "const secretSauce = 1;\n".repeat(80);
    call(
      "t_1",
      "tool:Write",
      "tool('Write',write('a.ts'))",
      "allow",
      "r1",
      JSON.stringify({ file_path: "a.ts", content }),
    );
    const [step] = evals.evalTasks.trajectory("task:t_1");
    expect(step?.args).toBe('{"file_path":"a.ts","content":"1840 chars"}');
    expect(step?.args).not.toContain("secretSauce");
  });
});

describe("parseItemRef", () => {
  it("splits at the last colon", () => {
    expect(parseItemRef("t_1a2b3c4d:overall")).toEqual({
      taskId: "t_1a2b3c4d",
      rubric: "overall",
    });
  });
  it.each(["overall", ":overall", "t_1:", "", "  :  "])("refuses %j", (bad) => {
    expect(parseItemRef(bad)).toHaveProperty("error");
  });
});

describe("get_eval_item", () => {
  it("is named get_eval_item and takes one item string", () => {
    expect(GET_EVAL_ITEM.name).toBe("get_eval_item");
    expect(GET_EVAL_ITEM.inputSchema).toMatchObject({
      required: ["item"],
      properties: { item: { type: "string" } },
    });
    expect(
      GET_EVAL_ITEM.toAction({
        id: "c1",
        name: "get_eval_item",
        args: { item: "t_1:overall" },
      }),
    ).toEqual({ action: { kind: "get_eval_item", item: "t_1:overall" } });
    expect(
      GET_EVAL_ITEM.toAction({ id: "c1", name: "get_eval_item", args: {} }),
    ).toHaveProperty("error");
  });

  it("is offered only to an agent with judges_evals", () => {
    const base = { id: "x" } as AgentSpec;
    expect(GET_EVAL_ITEM.offered?.(base)).toBe(false);
    expect(
      GET_EVAL_ITEM.offered?.({ ...base, judgesEvals: true } as AgentSpec),
    ).toBe(true);
  });

  it("returns the item: input, result, three steps with the deny and its rule, and the rubric sha", () => {
    task("t_1", "builder", "slugify added");
    call("t_1", "tool:Read", "tool('Read',read('/a',none))", "allow", "r1");
    call(
      "t_1",
      "tool:Bash",
      "tool('Bash',bash(x,x))",
      "deny",
      "bash_allowed/2",
    );
    call("t_1", "send_message", "send(lead)", "allow", "r3");
    const text = GET_EVAL_ITEM.execute(
      action("t_1:overall"),
      ctx(),
      decision,
      state,
    );
    const item = JSON.parse(text) as EvalItem;
    const file = readFileSync(join(repo, "evals/rubrics/overall.md"), "utf8");
    expect(item).toMatchObject({
      taskId: "t_1",
      agent: "builder",
      input: "add slugify",
      result: "slugify added",
      rubric: { name: "overall", sha: blobSha(file), text: file },
    });
    expect(item.trajectory).toHaveLength(3);
    expect(item.trajectory[1]).toMatchObject({
      decision: "deny",
      rule: "bash_allowed/2",
    });
  });

  it("trims a long result before it returns", () => {
    task("t_1", "builder", "x".repeat(50_000));
    const text = GET_EVAL_ITEM.execute(
      action("t_1:overall"),
      ctx(),
      decision,
      state,
    );
    expect(text.length).toBeLessThanOrEqual(24_000);
    expect(text).toContain("chars cut");
  });

  it("refuses an item whose task is the judge's own", () => {
    task("t_j", "eval-judge");
    const prepared = GET_EVAL_ITEM.prepare?.(action("t_j:overall"), ctx());
    expect(prepared).toEqual({ error: expect.stringMatching(/eval-judge/) });
  });

  it("refuses an item whose task is a labeller copy's", () => {
    task("t_l", "eval-labeller-sonnet");
    const prepared = GET_EVAL_ITEM.prepare?.(action("t_l:overall"), ctx());
    expect(prepared).toEqual({ error: expect.stringMatching(/labeller/) });
  });

  it("refuses an unknown task and an unknown rubric, naming it", () => {
    task("t_1");
    expect(GET_EVAL_ITEM.prepare?.(action("t_nope:overall"), ctx())).toEqual({
      error: expect.stringMatching(/t_nope/),
    });
    expect(GET_EVAL_ITEM.prepare?.(action("t_1:nope"), ctx())).toEqual({
      error: expect.stringMatching(/rubric.*nope/),
    });
  });
});

describe("the eval-judge agent file", () => {
  const judge = loadSpecs(join(repo, "agents")).find(
    (s) => s.id === "eval-judge",
  );

  it("loads on claude-sdk with sonnet, judges_evals and the checker profile", () => {
    expect(judge).toBeDefined();
    expect(judge).toMatchObject({
      runner: "claude-sdk",
      route: "claude-code",
      model: "sonnet",
      kind: "instantiated",
      evalProfile: "checker",
    });
    expect(judgesEvals(judge as AgentSpec)).toBe(true);
    expect(judge?.canMessage).toEqual([]);
  });
});

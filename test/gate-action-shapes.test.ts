// Explain accepts every action shape the gate's rules decide (parse_action/5 in
// rules/core/trace_steps.pl), so a new feature rule cannot be left unexplainable.
import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { SqliteDatabase } from "../src/adapters/out/sqlite/sqlite-database.ts";
import { systemIds } from "../src/adapters/out/system/ids.ts";
import { prologDeps } from "../src/main/deps.ts";
import { systemClock } from "./clock.ts";
import { engine, RULES_DIR } from "./prolog.ts";
import { AGENTS } from "./rules-golden-cases.ts";
import { createApp } from "./support/app.ts";

const root = mkdtempSync(join(tmpdir(), "gate-shapes-"));
const store = new SqliteDatabase(join(root, "agents.db"));
const app = createApp({
  ids: systemIds,
  clock: systemClock,
  store,
  agentsDir: AGENTS,
  token: "t",
  port: 7777,
  ...prologDeps({
    engine,
    rulesDir: RULES_DIR,
    agentsDir: AGENTS,
    traceMode: () => "all",
  }),
});
afterAll(() => {
  store.close();
  rmSync(root, { recursive: true, force: true });
});

async function explain(action: string) {
  const res = await app.request("http://127.0.0.1:7777/api/gate/explain", {
    method: "POST",
    headers: { authorization: "Bearer t", "content-type": "application/json" },
    body: JSON.stringify({ agent: "builder", action }),
  });
  return { status: res.status, body: await res.json() };
}

/** A ground sample of each name/arity a feature rule decides. */
const SAMPLES: Record<string, string> = {
  "amend_memory/4": "amend_memory(builder,role,remember,'{}')",
  "ask_human/0": "ask_human",
  "cancel_eval_run/1": "cancel_eval_run(e_1)",
  "cancel_task/1": "cancel_task(own)",
  "channel/2": "channel(read,['t1','lead',clean])",
  "close_report/1": "close_report(r_1)",
  "conclude_run/1": "conclude_run(e_1)",
  "create_task/2": "create_task(lead,none)",
  "custom_tool/2": "custom_tool(my_tool,'{}')",
  "eval_check/2": "eval_check(builder,'ls')",
  "eval_read/1": "eval_read(runs)",
  "feedback/1": "feedback(list)",
  "finish_node/1": "finish_node(pass)",
  "forget/1": "forget(role)",
  "get_eval_item/1": "get_eval_item(i_1)",
  "get_label_item/1": "get_label_item(t_1)",
  "get_task/1": "get_task(own)",
  "land_plugin/3": "land_plugin('/r',main,abc123)",
  "list_tasks/1": "list_tasks(mine)",
  "other/1": "other(edit_memory)",
  "plugin_read/1": "plugin_read(list_plugins)",
  "propose_change/2": "propose_change('[]',abc123)",
  "rate_task/1": "rate_task(t_1)",
  "recall/1": "recall(claude)",
  "record_finding/1": "record_finding(t_1)",
  "register_plugin/1": "register_plugin('/r')",
  "remember/1": "remember(role)",
  "reply_task/1": "reply_task(own)",
  "report_behaviour/1": "report_behaviour(t_1)",
  "run_eval/2": "run_eval(builder,regression)",
  "send/1": "send(lead)",
  "submit_label/1": "submit_label(pass)",
  "tool/2": "tool('Bash',bash('git status','git status'))",
  "turn/0": "turn",
  "update_task/0": "update_task",
  "workflow/2": "workflow(start,[wide,'{}'])",
};

// Denied to all, and no tool produces it, so nobody can ask to explain it.
const EXEMPT = ["answer_question/0"];

/** The name/arity of the action of every feature_rule/5 clause head. */
function ruleShapes(): string[] {
  const dir = join(RULES_DIR, "features");
  const shapes = new Set<string>();
  for (const file of readdirSync(dir).filter((f) => f.endsWith(".pl"))) {
    // The engine sees no host files, so it reads the file's text.
    const found = engine.once(
      `setup_call_cleanup(open_string(Text, In),
         findall(S,
           ( repeat, read_term(In, T, []),
             ( T == end_of_file -> !, fail ; true ),
             ( T = (H :- _) -> true ; H = T ),
             nonvar(H), H = feature_rule(_, _, A, _, _),
             functor(A, N, Ar), format(atom(S), '~w/~w', [N, Ar]) ),
           Shapes),
         close(In))`,
      { Text: readFileSync(join(dir, file), "utf8") },
    ) as { Shapes: unknown[] } | null;
    for (const s of found?.Shapes ?? []) shapes.add(String(s));
  }
  return [...shapes].sort();
}

describe("explain of an action shape", () => {
  it.each([
    "plugin_read(list_plugins)",
    "register_plugin('/r')",
    "land_plugin('/r',main,abc123)",
  ])("accepts the plugin action %s and returns a trace", async (action) => {
    const { status, body } = await explain(action);
    expect(body).not.toHaveProperty("error");
    expect(status).toBe(200);
    expect(body).toHaveProperty("trace.steps");
  });

  it.each([
    ["workflow(start,[approval,'{}'])", "ask"],
    ['workflow(define,["wide","{}"])', "ask"],
    ["workflow(define,[project,'{}'])", "allow"],
    ["workflow(status,[read,''])", "allow"],
    ["finish_node(pass)", "allow"],
  ])("decides %s as the tool call would be", async (action, decision) => {
    const { status, body } = await explain(action);
    expect(status).toBe(200);
    expect(body).toMatchObject({ decision });
  });

  it("refuses a workflow action with a reach that does not exist", async () => {
    expect((await explain("workflow(start,[far,'{}'])")).status).toBe(400);
  });

  it("accepts every shape a feature rule decides", async () => {
    const shapes = ruleShapes().filter((s) => !EXEMPT.includes(s));
    expect(shapes).toContain("tool/2");
    expect(shapes.filter((s) => !SAMPLES[s])).toEqual([]);
    const refused: string[] = [];
    for (const shape of shapes) {
      const { status } = await explain(SAMPLES[shape] as string);
      if (status !== 200) refused.push(shape);
    }
    expect(refused).toEqual([]);
  });
});

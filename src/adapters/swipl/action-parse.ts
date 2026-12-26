// What a caller typed (an action term, decision facts) is parsed in Prolog and
// checked before the gate sees it: an action is bound as `Action` only after
// parse_action/5 (rules/core/trace_steps.pl) found it ground and one of the
// documented shapes, a fact only after its name/arity is on a whitelist. The
// text never reaches call/1.

import type { Fact, PrologEngine } from "./engine.ts";
import { ActionInputError } from "./gate-explain.ts";

export { ActionInputError };

/** The facts that come with a decision (facts.ts `contextFacts`) and `granted/0`. */
export const DECISION_FACTS: ReadonlySet<string> = new Set([
  "tainted/0",
  "granted/0",
  "thread_hops/1",
  "thread_turns/1",
  "task_depth/1",
  "task_chain_agent/1",
  "open_tasks/1",
  "budget_left/1",
  "task_over_budget/0",
  "task_landed/1",
  "task_registered/1",
  "acting_workspace/1",
  "real_path/1",
  "real_dir/1",
  "path_unresolved/0",
  "acting_workdir/1",
  "tokens_below/2",
  "search_glob/1",
  "addressed_team/1",
  "capability_denied/2",
  "capability_risky/2",
]);

/** Throws an `ActionInputError` unless `text` is a valid action term. */
export function checkAction(engine: PrologEngine, text: string): void {
  const a = engine.once("parse_action(S, _, Status, Pos, Msg)", { S: text });
  const status = a?.Status;
  if (status === "ok") return;
  if (status === "syntax") {
    throw new ActionInputError({
      error: "syntax",
      message: String(a?.Msg),
      // 1-based, like an editor's column.
      column: Number(a?.Pos) + 1,
    });
  }
  throw new ActionInputError({
    error: "action",
    message: `'${text}' is not an action term`,
  });
}

const FACT =
  "catch(( term_string(T, S, [syntax_errors(error)]), ground(T), T =.. L ), _, fail)";

/** A fact from its `writeq` text; its name/arity must be in `allowed`. */
export function parseFact(
  engine: PrologEngine,
  text: string,
  allowed: ReadonlySet<string>,
): Fact {
  const found = engine.once(FACT, { S: text });
  const parts = found?.L;
  const bad = (why: string) =>
    new ActionInputError({
      error: "action",
      message: `fact '${text}': ${why}`,
    });
  if (!Array.isArray(parts) || typeof parts[0] !== "string") {
    throw bad("not a fact");
  }
  const [name, ...args] = parts as [string, ...unknown[]];
  if (!args.every((a) => typeof a === "string" || typeof a === "number")) {
    throw bad("arguments must be atoms or numbers");
  }
  if (!allowed.has(`${name}/${args.length}`)) {
    throw bad(`${name}/${args.length} is not a fact it may name`);
  }
  return { name, args: args as Fact["args"] };
}

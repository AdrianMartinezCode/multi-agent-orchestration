// Read-only evaluation of the gate for the explain, re-evaluation and matrix
// endpoints (ADR 0153): the same engine as a live decision, in the same
// synchronous assert → query → clear block, so nothing interleaves with one.
// Nothing here touches the audit or the traces, and the facts are cleared
// before the block ends; the next live decision asserts its own full set.

import type { D, Explanation, Matrix, Trace } from "../../contract/gate.ts";
import type { AgentSpec } from "../../core/domain/types.ts";
import { checkAction, DECISION_FACTS, parseFact } from "./action-parse.ts";
import type { Fact } from "./engine.ts";
import { agentFactPreds, RulesBrowser } from "./entities.ts";
import { factText } from "./fact-text.ts";
import { agentFacts as specFacts } from "./facts.ts";
import { plainOf } from "./gate.ts";
import {
  type ActionInputError,
  type ExplainRequest,
  type GateExplainer,
  MATRIX_MAX_ACTIONS,
  MATRIX_MAX_AGENTS,
  type MatrixRequest,
  MatrixTooLargeError,
  UnknownGateAgentError,
} from "./gate-explain.ts";
import type { PrologRules } from "./rules.ts";
import { buildTrace, DEFAULT_NODE_CAP, runTraceText } from "./trace-query.ts";
import type { PlainSteps } from "./trace-steps.ts";

const PLAIN =
  "parse_action(S, Action, ok, _, _), " +
  "decide_steps(Agent, Action, steps(D0-R0, D1-R1, D2-R2), D, R), " +
  "Steps = [D0, R0, D1, R1, D2, R2]";

const RULES_ERROR = { decision: "deny" as D, rule: "rules_error/0" };

const fact = (name: string): Fact => ({ name, args: [] });

export class PrologExplainer implements GateExplainer {
  private readonly browser: RulesBrowser;
  private readonly agentPreds: ReadonlySet<string>;

  constructor(
    private readonly rules: PrologRules,
    private readonly agents: () => AgentSpec[],
  ) {
    this.browser = new RulesBrowser(rules, agents);
    this.agentPreds = agentFactPreds(rules.dir);
  }

  version() {
    this.rules.load();
    return this.rules.version();
  }

  agentIds(): string[] {
    return this.agents().map((s) => s.id);
  }

  entities() {
    return this.browser.entities();
  }

  entity(id: string) {
    return this.browser.entity(id);
  }

  affected(query: { rule?: string; pred?: string }) {
    return this.browser.affected(query);
  }

  explain(req: ExplainRequest): Explanation {
    const specs = this.agents();
    this.knows(specs, req.agent);
    this.rules.load();
    const { engine } = this.rules;
    checkAction(engine, req.action);
    const context = this.decisionFacts(req);
    const agent = this.agentFacts(specs, req.agentFacts);
    if (req.agent !== "human") {
      this.rules.checkAgent(req.agent);
      const team = specs.find((s) => s.id === req.agent)?.team;
      if (team) this.rules.checkTeam(team);
    }
    const version = this.rules.version();
    engine.assertFacts([...agent, ...context]);
    try {
      let plain: PlainSteps | undefined;
      try {
        plain = plainOf(
          engine.once(PLAIN, { Agent: req.agent, S: req.action }),
        );
      } catch {
        // An error in the rules is the answer deny, rules_error/0, as live.
      }
      const answer = plain?.final ?? RULES_ERROR;
      const traced = runTraceText(
        engine,
        req.agent,
        req.action,
        DEFAULT_NODE_CAP,
      );
      const steps: PlainSteps = plain ?? {
        after: [RULES_ERROR, RULES_ERROR, RULES_ERROR],
        final: RULES_ERROR,
      };
      const trace: Trace = buildTrace(traced.raw, {
        rulesVersion: version.hash,
        decisionFacts: context.map(factText),
        agentFacts: agent.filter((f) => f.args[0] === req.agent),
        decisionPreds: new Set(DECISION_FACTS),
        plain: steps,
        sources: this.rules.clauseSources(),
      });
      if (traced.decision !== answer.decision || traced.rule !== answer.rule) {
        trace.invalid = { decision: traced.decision, rule: traced.rule };
      }
      return { decision: answer.decision, rule: answer.rule, trace };
    } finally {
      engine.assertFacts([]);
    }
  }

  matrix(req: MatrixRequest): Matrix {
    const specs = this.agents();
    const ids = req.agents ?? specs.map((s) => s.id);
    if (
      ids.length > MATRIX_MAX_AGENTS ||
      req.actions.length > MATRIX_MAX_ACTIONS
    ) {
      throw new MatrixTooLargeError(
        `a matrix is at most ${MATRIX_MAX_AGENTS} agents by ${MATRIX_MAX_ACTIONS} actions`,
      );
    }
    for (const id of ids) this.knows(specs, id);
    this.rules.load();
    const { engine } = this.rules;
    for (const a of req.actions) checkAction(engine, a.term);
    const context = this.decisionFacts(req);
    const agent = this.agentFacts(specs);
    engine.assertFacts([...agent, ...context]);
    try {
      return {
        rulesVersion: this.rules.version().hash,
        columns: req.actions.map(({ label, term }) => ({ label, term })),
        rows: ids.map((id) => ({
          agent: id,
          cells: req.actions.map((a) => this.cell(id, a.term, specs)),
        })),
      };
    } finally {
      engine.assertFacts([]);
    }
  }

  private cell(
    agent: string,
    term: string,
    specs: AgentSpec[],
  ): { decision: D; rule: string; error?: string } {
    try {
      if (agent !== "human") {
        this.rules.checkAgent(agent);
        const team = specs.find((s) => s.id === agent)?.team;
        if (team) this.rules.checkTeam(team);
      }
      const found = this.rules.engine.once(PLAIN, { Agent: agent, S: term });
      const { final } = plainOf(found);
      return { decision: final.decision, rule: final.rule };
    } catch (err) {
      return { ...RULES_ERROR, error: String(err) };
    }
  }

  private knows(specs: AgentSpec[], id: string): void {
    if (id !== "human" && !specs.some((s) => s.id === id)) {
      throw new UnknownGateAgentError(`no agent '${id}'`);
    }
  }

  /** The decision facts: those given (none by default), then the shortcuts. */
  private decisionFacts(req: {
    facts?: string[];
    tainted?: boolean;
    granted?: boolean;
  }): Fact[] {
    const given = (req.facts ?? []).map((t) =>
      parseFact(this.rules.engine, t, DECISION_FACTS),
    );
    const byText = new Map(given.map((f) => [factText(f), f]));
    for (const [flag, name] of [
      [req.tainted, "tainted"],
      [req.granted, "granted"],
    ] as const) {
      if (flag === true) byText.set(name, fact(name));
      if (flag === false) byText.delete(name);
    }
    return [...byText.values()];
  }

  /** Every agent's facts from its spec, then the caller's removals and additions. */
  private agentFacts(
    specs: AgentSpec[],
    mods?: { add?: string[]; remove?: string[] },
  ): Fact[] {
    const drop = new Set(mods?.remove ?? []);
    const added = (mods?.add ?? []).map((t) =>
      parseFact(this.rules.engine, t, this.agentPreds),
    );
    const kept = specFacts(specs).filter((f) => !drop.has(factText(f)));
    return [...kept, ...added];
  }
}

export type { ActionInputError };

import type { ModelAdapter } from "../../../ports/model.ts";
import type { RouterEntry, RuleWhen } from "../../domain/models/config.ts";
import type {
  RouteContext,
  TurnEvent,
  TurnRequest,
} from "../../domain/types.ts";
import { estimateTokens } from "./chain.ts";

// A task router (ADR 0062): the first rule whose conditions all hold picks the
// target, else the default. Rules are evaluated on every model call.

/** Whether every condition `when` gives holds for this call. */
export function ruleMatches(
  when: RuleWhen,
  ctx: RouteContext | undefined,
  tokens: number,
): boolean {
  if (when.agent && !(ctx && when.agent.includes(ctx.agent))) return false;
  if (when.tags && !(ctx && when.tags.some((t) => ctx.tags.includes(t)))) {
    return false;
  }
  if (when.from && !(ctx && when.from.includes(ctx.from))) return false;
  if (when.match && !(ctx && new RegExp(when.match, "i").test(ctx.body))) {
    return false;
  }
  if (when.minTokens !== undefined && tokens < when.minTokens) return false;
  if (when.maxTokens !== undefined && tokens > when.maxTokens) return false;
  return true;
}

/** The rule and target for a call. */
export function pickRoute(
  router: RouterEntry,
  req: TurnRequest,
): { rule: string; target: string } {
  const tokens = estimateTokens(req);
  for (const rule of router.rules) {
    if (ruleMatches(rule.when, req.context, tokens)) {
      return { rule: rule.name, target: rule.use };
    }
  }
  return { rule: "default", target: router.default };
}

export class RouterModel implements ModelAdapter {
  constructor(
    readonly id: string,
    private readonly router: RouterEntry,
    /** Resolves a target (model, chain or inline chain) to its adapter. */
    private readonly resolve: (target: string) => ModelAdapter,
  ) {}

  async *complete(req: TurnRequest): AsyncIterable<TurnEvent> {
    const { rule, target } = pickRoute(this.router, req);
    yield { type: "route", router: this.id, rule, target };
    yield* this.resolve(target).complete(req);
  }

  cost(): number {
    return 0; // the target reports its own cost in `done`
  }
}

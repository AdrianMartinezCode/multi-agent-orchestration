// `POST /gate/antigravity`: agy's PreToolUse hook. The call is mapped to a
// Claude tool and decided by decideToolUse, the same as `POST /gate`; whatever
// cannot be decided is denied. Every call and its decision is kept on the turn,
// for the runner to hold the stream's tool steps against
// (docs/plan/antigravity-cli/spec.md, fail-closed layer 4).
import type { Context } from "hono";
import type { HookCall, OpenTurn, TurnRegistry } from "../../core/app/turns.ts";
import { isRecord, keyArgument, mapAgyCall } from "../antigravity/tool-map.ts";
import { bearer } from "./auth.ts";
import { decideToolUse, type HookDeps } from "./gate-route.ts";

/** A decision, and the reason agy's model sees. */
type Reply = { decision: HookCall["decision"]; reason: string };

const RULE = "antigravity_tool_map";

async function decide(
  deps: HookDeps,
  turn: OpenTurn,
  name: string,
  call: Record<string, unknown>,
  cwd: unknown,
): Promise<Reply> {
  const { id, args } = call;
  const mapped =
    name && isRecord(args)
      ? mapAgyCall(name, args, { cwd, workdir: turn.workdir })
      : { deny: "malformed hook call" };
  if ("deny" in mapped) {
    // The rules never saw this call, so it is audited here.
    deps.store.audit({
      agent: turn.agent.load().id,
      action: `tool:${name || "unknown"}`,
      args: isRecord(args) ? args : {},
      decision: "deny",
      rule: RULE,
      messageId: turn.message.id,
    });
    return { decision: "deny", reason: `denied by ${RULE}: ${mapped.deny}` };
  }
  const { hookSpecificOutput: out } = await decideToolUse(deps, turn, {
    ...mapped,
    id: typeof id === "string" ? id : "",
  });
  return {
    decision: out.permissionDecision === "allow" ? "allow" : "deny",
    reason: out.permissionDecisionReason,
  };
}

export async function antigravityGateHook(
  c: Context,
  deps: HookDeps & { turns: TurnRegistry },
) {
  const turn = deps.turns.get(bearer(c));
  if (!turn) return c.json({ error: "missing or bad turn token" }, 401);

  const body: unknown = await c.req.json().catch(() => null);
  const hook = isRecord(body) ? body : {};
  const call = isRecord(hook.toolCall) ? hook.toolCall : {};
  const name = typeof call.name === "string" ? call.name : "";
  const reply = await decide(deps, turn, name, call, hook.cwd).catch(
    (e: unknown): Reply => ({
      decision: "deny",
      reason: `the gate failed: ${e instanceof Error ? e.message : String(e)}`,
    }),
  );
  turn.hookCalls.push({
    tool: name,
    key: keyArgument(name, isRecord(call.args) ? call.args : {}),
    decision: reply.decision,
  });
  // agy runs a call only on `auto_approve`; `allow` was never probed.
  return c.json({
    decision: reply.decision === "allow" ? "auto_approve" : "deny",
    reason: reply.reason,
  });
}

// /api/gate/* and /api/settings/gate-traces (ADR 0149): the gate's decisions,
// their traces, the rules browser, and the read-only explain, re-evaluate and
// matrix. Only the settings PUT writes; the access rules are auth.ts's.

import type { Context, Hono } from "hono";
import type { Trace, TraceSettingsView } from "../../contract/gate.ts";
import {
  parseDecisionFilter,
  toDecision,
  wholeNumber,
} from "../../core/app/gate-view.ts";
import { modeFor, parseTraceSettings } from "../../core/domain/gate-traces.ts";
import {
  ActionInputError,
  type ExplainRequest,
  type GateExplainer,
  type MatrixRequest,
  MatrixTooLargeError,
  UnknownGateAgentError,
} from "../../ports/gate-explain.ts";
import type { GateQueries } from "../../ports/store/gate.ts";
import type { Repositories } from "../../ports/store/store.ts";
import { RulesLoadError } from "../swipl/rules.ts";

export type GateApiStore = GateQueries &
  Pick<Repositories, "gateTraces" | "traceSettings">;

const DAY_MS = 24 * 60 * 60 * 1000;

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

const strings = (v: unknown): v is string[] =>
  Array.isArray(v) && v.every((s) => typeof s === "string");

/** A request body that is wrong, with the message of what. */
class BadBody extends Error {}

function explainBody(body: unknown): ExplainRequest {
  if (!isRecord(body)) throw new BadBody("expected a JSON object");
  const { agent, action, facts, agentFacts, tainted, granted } = body;
  if (typeof agent !== "string" || typeof action !== "string") {
    throw new BadBody("agent and action must be strings");
  }
  if (facts !== undefined && !strings(facts)) {
    throw new BadBody("facts must be a list of strings");
  }
  let mods: ExplainRequest["agentFacts"];
  if (agentFacts !== undefined) {
    const { add, remove } = isRecord(agentFacts) ? agentFacts : {};
    if (
      !isRecord(agentFacts) ||
      (add !== undefined && !strings(add)) ||
      (remove !== undefined && !strings(remove))
    ) {
      throw new BadBody(
        "agentFacts must be { add?: string[], remove?: string[] }",
      );
    }
    mods = { ...(add && { add }), ...(remove && { remove }) };
  }
  for (const [name, v] of [
    ["tainted", tainted],
    ["granted", granted],
  ] as const) {
    if (v !== undefined && typeof v !== "boolean") {
      throw new BadBody(`${name} must be a boolean`);
    }
  }
  return {
    agent,
    action,
    ...(facts && { facts }),
    ...(mods && { agentFacts: mods }),
    ...(typeof tainted === "boolean" && { tainted }),
    ...(typeof granted === "boolean" && { granted }),
  };
}

function matrixBody(body: unknown): MatrixRequest {
  if (!isRecord(body)) throw new BadBody("expected a JSON object");
  const { agents, actions, tainted, granted } = body;
  if (agents !== undefined && !strings(agents)) {
    throw new BadBody("agents must be a list of strings");
  }
  if (
    !Array.isArray(actions) ||
    !actions.every(
      (a) =>
        isRecord(a) &&
        typeof a.label === "string" &&
        typeof a.term === "string",
    )
  ) {
    throw new BadBody("actions must be a list of { label, term }");
  }
  for (const [name, v] of [
    ["tainted", tainted],
    ["granted", granted],
  ] as const) {
    if (v !== undefined && typeof v !== "boolean") {
      throw new BadBody(`${name} must be a boolean`);
    }
  }
  return {
    ...(agents && { agents }),
    actions: actions as MatrixRequest["actions"],
    tainted: tainted === true,
    granted: granted === true,
  };
}

/** The 4xx and 5xx an evaluation's errors map to; rethrows the others. */
function failed(c: Context, err: unknown) {
  if (err instanceof ActionInputError) return c.json(err.body, 400);
  if (err instanceof BadBody) {
    return c.json({ error: "body", message: err.message }, 400);
  }
  if (err instanceof MatrixTooLargeError) {
    return c.json({ error: "too_large", message: err.message }, 400);
  }
  if (err instanceof UnknownGateAgentError) {
    return c.json({ error: "unknown_agent", message: err.message }, 404);
  }
  if (err instanceof RulesLoadError) {
    return c.json({ error: "rules_error", message: err.message }, 503);
  }
  throw err;
}

export function gateApiRoutes(
  app: Hono,
  deps: { store: GateApiStore; explainer?: GateExplainer },
): void {
  const { store } = deps;
  const noEngine = (c: Context) =>
    c.json({ error: "unavailable", message: "no gate engine here" }, 503);

  app.get("/api/gate/decisions", (c) => {
    const filter = parseDecisionFilter((k) => c.req.query(k));
    if (typeof filter === "string") return c.json({ error: filter }, 400);
    const { rows, next } = store.gateDecisions(filter);
    return c.json({
      decisions: rows.map(toDecision),
      ...(next !== undefined && { next }),
    });
  });

  app.get("/api/gate/decisions/:id", (c) => {
    const id = wholeNumber(c.req.param("id"));
    const row = id === undefined ? null : store.gateDecision(id);
    if (!row) return c.json({ error: "not_found" }, 404);
    return c.json(toDecision(row));
  });

  app.get("/api/gate/decisions/:id/trace", (c) => {
    const id = wholeNumber(c.req.param("id"));
    const row = id === undefined ? null : store.gateDecision(id);
    if (!row) return c.json({ error: "not_found" }, 404);
    const json =
      row.traceId === null ? null : store.gateTraces.read(row.traceId);
    if (json === null) {
      return c.json(
        {
          error: "not_recorded",
          recordingMode: modeFor(store.traceSettings.get(), row.agent),
        },
        404,
      );
    }
    return c.json({ ...(JSON.parse(json) as Trace), decisionId: row.id });
  });

  app.post("/api/gate/decisions/:id/reevaluate", (c) => {
    const { explainer } = deps;
    if (!explainer) return noEngine(c);
    const id = wholeNumber(c.req.param("id"));
    const row = id === undefined ? null : store.gateDecision(id);
    if (!row) return c.json({ error: "not_found" }, 404);
    if (row.term === null) {
      return c.json(
        { error: "no_action", message: "the decision stored no action term" },
        409,
      );
    }
    try {
      const result = explainer.explain({
        agent: row.agent,
        action: row.term,
        facts: row.facts,
      });
      const { hash, files } = explainer.version();
      const before = row.rulesVersion
        ? store.gateRulesFiles(row.rulesVersion)
        : null;
      const changedFiles = before
        ? [...new Set([...Object.keys(before), ...Object.keys(files)])]
            .filter((f) => before[f] !== files[f])
            .sort()
        : [];
      return c.json({
        ...result,
        trace: { ...result.trace, decisionId: row.id },
        reEvaluation: {
          at: new Date().toISOString(),
          rulesVersion: hash,
          originalRulesVersion: row.rulesVersion,
          changedFiles,
          storedFacts: row.facts,
          sameResult:
            result.decision === row.decision && result.rule === row.rule,
        },
      });
    } catch (err) {
      return failed(c, err);
    }
  });

  app.post("/api/gate/explain", async (c) => {
    const { explainer } = deps;
    if (!explainer) return noEngine(c);
    try {
      const body = explainBody(await c.req.json().catch(() => null));
      return c.json(explainer.explain(body));
    } catch (err) {
      return failed(c, err);
    }
  });

  app.get("/api/gate/rules", (c) => {
    const { explainer } = deps;
    if (!explainer) return noEngine(c);
    try {
      return c.json({
        version: explainer.version(),
        entities: explainer.entities(),
      });
    } catch (err) {
      return failed(c, err);
    }
  });

  app.get("/api/gate/rules/affected", (c) => {
    const { explainer } = deps;
    if (!explainer) return noEngine(c);
    const rule = c.req.query("rule");
    const pred = c.req.query("pred");
    if ((rule === undefined) === (pred === undefined)) {
      return c.json({ error: "give either rule or pred" }, 400);
    }
    try {
      const found = explainer.affected({
        ...(rule !== undefined && { rule }),
        ...(pred !== undefined && { pred }),
      });
      if (!found) return c.json({ error: "not_found" }, 404);
      if (rule === undefined) return c.json(found);
      const changed = store.gateChanged(
        rule.replace(/\/\d+$/, ""),
        new Date(Date.now() - 7 * DAY_MS).toISOString(),
      );
      return c.json({
        ...found,
        agents: found.agents.map((a) => ({
          ...a,
          changed7d: changed[a.id] ?? {},
        })),
      });
    } catch (err) {
      return failed(c, err);
    }
  });

  app.get("/api/gate/rules/:entity", (c) => {
    const { explainer } = deps;
    if (!explainer) return noEngine(c);
    try {
      const entity = explainer.entity(c.req.param("entity"));
      return entity ? c.json(entity) : c.json({ error: "not_found" }, 404);
    } catch (err) {
      return failed(c, err);
    }
  });

  app.post("/api/gate/matrix", async (c) => {
    const { explainer } = deps;
    if (!explainer) return noEngine(c);
    try {
      return c.json(
        explainer.matrix(matrixBody(await c.req.json().catch(() => null))),
      );
    } catch (err) {
      return failed(c, err);
    }
  });

  app.get("/api/settings/gate-traces", (c) => {
    const { traces, bytes } = store.gateTraces.stats();
    const body: TraceSettingsView = {
      ...store.traceSettings.get(),
      stats: { tracesBytes: bytes, traces, ...limitsOf(store) },
    };
    return c.json(body);
  });

  app.put("/api/settings/gate-traces", async (c) => {
    const body = await c.req.json().catch(() => null);
    try {
      if (
        !isRecord(body) ||
        Object.keys(body).some((k) => k !== "default" && k !== "agents") ||
        body.default === undefined ||
        body.agents === undefined
      ) {
        throw new Error(
          'expected exactly { "default": mode, "agents": { id: mode } }',
        );
      }
      const settings = parseTraceSettings(body);
      const known = deps.explainer?.agentIds();
      for (const id of Object.keys(settings.agents)) {
        if (known && !known.includes(id))
          throw new Error(`unknown agent '${id}'`);
      }
      store.traceSettings.put(settings);
    } catch (err) {
      return c.json(
        {
          error: "settings",
          message: String(err instanceof Error ? err.message : err),
        },
        400,
      );
    }
    return c.json(store.traceSettings.get());
  });
}

const limitsOf = (store: GateApiStore) => {
  const { maxBytes, maxDays } = store.gateTraces.limits();
  return { maxBytes, maxDays };
};

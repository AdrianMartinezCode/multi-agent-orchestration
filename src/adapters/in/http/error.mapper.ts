// The one place where an error becomes an HTTP answer (docs/standards/patterns.md).
import type { Context, Hono } from "hono";
import { HTTPException } from "hono/http-exception";
import { ZodError, z } from "zod";
import { ApprovalNotPendingError } from "../../../core/approval/domain/errors/approval-not-pending.error.ts";
import { PluginRegistryFileError } from "../../../core/plugin/domain/errors/plugin-registry-file.error.ts";
import {
  DomainError,
  type ErrorKind,
} from "../../../core/shared/domain.error.ts";
import { SkillInUseError } from "../../../features/skills/domain/errors/skill-in-use.error.ts";
import { SkillRefusedError } from "../../../features/skills/domain/errors/skill-refused.error.ts";
import { ShapeRefusedError } from "../../../features/workflows/domain/errors/shape-refused.error.ts";
import { gateErrorResponse } from "./gate/gate-error.response.ts";

const STATUS = {
  invalid: 400,
  denied: 403,
  not_found: 404,
  conflict: 409,
} as const satisfies Record<ErrorKind, number>;

/** A refusal of the core as an answer: its message and the status of its kind. */
export const refusal = (c: Context, e: DomainError) =>
  c.json({ error: e.message }, STATUS[e.kind]);

/**
 * A 400 for a body of the wrong shape, with the route's own text, and the field
 * it is about when the answer names it; a request's `parse` throws it.
 */
export const wrongShape = (error: string, field?: string) =>
  new HTTPException(400, {
    res: Response.json({ error, field }, { status: 400 }),
  });

/** Every route's errors. One the server does not know answers as Hono does by default. */
export function mapErrors(app: Hono): void {
  app.onError((e, c) => {
    if (e instanceof ZodError)
      return c.json({ error: z.prettifyError(e) }, 400);
    // Only deciding one reaches here, and it words it shorter than the core does.
    if (e instanceof ApprovalNotPendingError) {
      return c.json(
        { error: `approval ${e.id} is ${e.status}` },
        STATUS[e.kind],
      );
    }
    // No refusal, yet the person must read which file to fix.
    if (e instanceof PluginRegistryFileError)
      return c.json({ error: e.message }, 500);
    const gate = gateErrorResponse(e);
    if (gate) return c.json(gate.body, gate.status);
    // A shape's or a skill's refusal lists every problem, to correct them at once.
    if (e instanceof ShapeRefusedError || e instanceof SkillRefusedError) {
      return c.json({ error: e.message, problems: e.problems }, STATUS[e.kind]);
    }
    if (e instanceof SkillInUseError) {
      return c.json({ error: e.message, agents: e.agents }, STATUS[e.kind]);
    }
    if (e instanceof DomainError) return refusal(c, e);
    if (e instanceof HTTPException) return e.getResponse();
    console.error(e);
    return c.text("Internal Server Error", 500);
  });
}

import type { Hono } from "hono";
import { decideApproval, staleApproval } from "../approvals.ts";
import { dismissIfStale, emitDismissed } from "../dismiss.ts";
import type { EventBus } from "../events.ts";
import type { Store } from "../store.ts";

/**
 * `GET /api/approvals` lists pending requests; `POST /api/approvals/:id`
 * with `{ approve, reason? }` decides one (ADR 0037).
 */
export function approvalRoutes(
  app: Hono,
  deps: { store: Store; events: EventBus },
): void {
  app.get("/api/approvals", (c) => c.json(deps.store.approvals.pending()));

  app.post("/api/approvals/:id", async (c) => {
    const id = c.req.param("id");
    const body = (await c.req.json().catch(() => null)) as Record<
      string,
      unknown
    > | null;
    const approve = body?.approve;
    const reason = body?.reason;
    if (
      typeof approve !== "boolean" ||
      (reason !== undefined && typeof reason !== "string")
    ) {
      return c.json(
        { error: 'expected JSON { "approve": boolean, "reason"?: string }' },
        400,
      );
    }
    const current = deps.store.approvals.get(id);
    if (!current) return c.json({ error: `no approval ${id}` }, 404);
    if (current.status !== "pending") {
      return c.json({ error: `approval ${id} is ${current.status}` }, 409);
    }
    const stale = deps.store.transaction(() =>
      dismissIfStale(deps.store, current.thread),
    );
    if (stale) {
      emitDismissed(deps.events, stale);
      return c.json({ error: staleApproval(id, stale.why) }, 409);
    }
    const { approval } = decideApproval(deps, id, approve, reason);
    return c.json(approval);
  });
}

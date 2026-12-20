// Memory over HTTP (ADR 0151): every agent's notes by project, and the human's
// Claude Code notes for a repo. Both read only.
import type { Context, Hono } from "hono";
import { defaultMemoryRoot } from "../../../adapters/definitions/memory-root.ts";
import {
  TaskError,
  type TaskServiceDeps,
} from "../../../core/app/task-service.ts";
import type { RouteEnv } from "../../adapter-types.ts";
import {
  ChangeConflictError,
  confirmChange,
  rejectChange,
} from "../app/changes.ts";
import { claudeNotes } from "../app/claude.ts";
import type { NotesCtx } from "../app/notes.ts";
import { loadOverview } from "./load-overview.ts";

export function memoryRoutes(
  app: Hono,
  deps: TaskServiceDeps,
  env: RouteEnv,
): void {
  app.get("/api/memory", (c) =>
    c.json(
      loadOverview(
        env.agentsDir,
        env.memoryRoot,
        deps.store,
        deps.definitions.plugins().plugins,
      ),
    ),
  );

  app.get("/api/memory/claude", (c) => {
    const path = c.req.query("path");
    if (!path) return c.json({ error: "path is required" }, 400);
    return c.json(claudeNotes().notesFor(path));
  });

  // Changes outside sessions proposed (ADR 0169). The human's confirm and
  // reject take the page token only, like every /api route: an outside
  // session's token is refused before these run, and `decide_approval` never
  // reaches them.
  const ctx = (): NotesCtx => ({
    store: deps.store,
    memoryRoot: env.memoryRoot ?? defaultMemoryRoot(),
    definitions: deps.definitions,
  });
  const failed = (c: Context, e: unknown) => {
    if (e instanceof ChangeConflictError) {
      return c.json({ error: e.message }, 409);
    }
    if (e instanceof TaskError) {
      return c.json({ error: e.message }, e.code === "not_found" ? 404 : 400);
    }
    throw e;
  };

  app.get("/api/memory/changes", (c) =>
    c.json(
      c.req.query("status") === "all"
        ? deps.store.memoryChanges.all()
        : deps.store.memoryChanges.pending(),
    ),
  );

  app.post("/api/memory/changes/:id/confirm", (c) => {
    try {
      return c.json(confirmChange(ctx(), c.req.param("id")));
    } catch (e) {
      return failed(c, e);
    }
  });

  app.post("/api/memory/changes/:id/reject", async (c) => {
    const body = (await c.req.json().catch(() => null)) as {
      reason?: unknown;
    } | null;
    const reason = body?.reason;
    if (reason !== undefined && typeof reason !== "string") {
      return c.json({ error: 'expected JSON { "reason"?: string }' }, 400);
    }
    try {
      return c.json(rejectChange(ctx(), c.req.param("id"), reason));
    } catch (e) {
      return failed(c, e);
    }
  });
}

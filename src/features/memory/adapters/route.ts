// Memory over HTTP (ADR 0151): every agent's notes by project, and the human's
// Claude Code notes for a repo. Both read only.
import type { Hono } from "hono";
import type { TaskServiceDeps } from "../../../core/app/task-service.ts";
import type { RouteEnv } from "../../adapter-types.ts";
import { claudeNotes } from "../app/claude.ts";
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
}

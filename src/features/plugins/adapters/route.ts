import type { Hono } from "hono";
import type { TaskServiceDeps } from "../../../core/app/task-service.ts";
import type { RouteEnv } from "../../adapter-types.ts";
import { list, type PluginView } from "../app/list.ts";
import { pluginsDeps } from "./wiring.ts";

export type PluginListingView = { plugins: PluginView[] };

/**
 * `GET /api/plugins`: the same list as `pnpm cli plugins --json`, read on each
 * call. Read-only on purpose: there is no route to trust, register or remove a
 * plugin, so trusting code stays a human act at the terminal (ADR 0154,
 * decision 9). A server with no registry file (a sandbox) lists none.
 */
export function pluginsRoutes(
  app: Hono,
  deps: Pick<TaskServiceDeps, "definitions" | "store" | "clock">,
  env: RouteEnv,
): void {
  app.get("/api/plugins", (c) => {
    if (env.pluginsFile === undefined) {
      return c.json({ plugins: [] } satisfies PluginListingView);
    }
    try {
      const plugins = list(
        pluginsDeps({
          file: env.pluginsFile,
          serverRoot: deps.definitions.root.serverRoot,
          store: deps.store,
          clock: deps.clock,
        }),
      );
      return c.json({ plugins } satisfies PluginListingView);
    } catch (err) {
      return c.json({ error: (err as Error).message }, 500);
    }
  });
}

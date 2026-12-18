import type { Hono } from "hono";
import type { TeamView } from "../../contract/views.ts";
import { attachedNames } from "../../core/domain/workflows/listing.ts";
import type { Definitions } from "../../ports/definitions.ts";

export type { TeamView };

/**
 * `GET /api/teams`: the valid teams of core and of each plugin, read on each
 * call; a broken team file is left out. A plugin's team is `<plugin>.<folder>`,
 * and core's ids hold no dot, so the prefix names its plugin (ADR 0154).
 */
export function teamsRoutes(
  app: Hono,
  deps: { definitions: Pick<Definitions, "teams" | "workflows"> },
): void {
  app.get("/api/teams", (c) => {
    const teams = deps.definitions.teams().teams;
    const listing = deps.definitions.workflows();
    return c.json(
      teams.map(({ id, name, description, lead, members }): TeamView => {
        const dot = id.indexOf(".");
        return {
          id,
          ...(dot > 0 && { plugin: id.slice(0, dot) }),
          name,
          description,
          lead,
          members,
          workflows: attachedNames(listing, [`team:${id}`]),
        };
      }),
    );
  });
}

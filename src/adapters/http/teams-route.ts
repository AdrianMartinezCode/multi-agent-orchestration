import type { Hono } from "hono";
import type { TeamView } from "../../contract/views.ts";
import { attachedNames } from "../../core/domain/workflows/listing.ts";
import { loadTeams } from "../definitions/teams.ts";
import { listWorkflows } from "../definitions/workflow-listing.ts";

export type { TeamView };

/** `GET /api/teams`: the valid teams, read on each call; a broken team file is left out. */
export function teamsRoutes(app: Hono, deps: { agentsDir: string }): void {
  app.get("/api/teams", (c) => {
    const teams = loadTeams(deps.agentsDir).teams;
    const listing = listWorkflows(deps.agentsDir);
    return c.json(
      teams.map(
        ({ id, name, description, lead, members }): TeamView => ({
          id,
          name,
          description,
          lead,
          members,
          workflows: attachedNames(listing, [`team:${id}`]),
        }),
      ),
    );
  });
}

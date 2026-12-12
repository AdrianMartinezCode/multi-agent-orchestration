import type { Hono } from "hono";
import { attachedNames } from "../../core/domain/workflows/listing.ts";
import { loadTeams } from "../definitions/teams.ts";
import { listWorkflows } from "../definitions/workflow-listing.ts";

/** A team as the page shows it: no charter, no folder (ADR 0096). */
export type TeamView = {
  id: string;
  name: string;
  description: string;
  lead: string;
  /** Every member, the lead first. */
  members: string[];
  /** Names of the workflows the team attaches that resolve (ADR 0115). */
  workflows: string[];
};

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

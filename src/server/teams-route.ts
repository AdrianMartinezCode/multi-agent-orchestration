import type { Hono } from "hono";
import { loadTeams } from "../teams.ts";

/** A team as the page shows it: no charter, no folder (ADR 0096). */
export type TeamView = {
  id: string;
  name: string;
  description: string;
  lead: string;
  /** Every member, the lead first. */
  members: string[];
};

/** `GET /api/teams`: the valid teams, read on each call; a broken team file is left out. */
export function teamsRoutes(app: Hono, deps: { agentsDir: string }): void {
  app.get("/api/teams", (c) =>
    c.json(
      loadTeams(deps.agentsDir).teams.map(
        ({ id, name, description, lead, members }): TeamView => ({
          id,
          name,
          description,
          lead,
          members,
        }),
      ),
    ),
  );
}

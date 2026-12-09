import type { AgentCard, TeamView } from "./wire.ts";

// Teams on the page: roster groups and the "To" options (ADR 0096). Pure, so
// the components stay small.

export type RosterGroup = { team?: TeamView; agents: AgentCard[] };

/**
 * One group per team (the lead first, as the team lists its members), then a
 * group with no team for everyone else, broken agents included. With
 * `keepBroken` a broken agent stays in its team (the Agents tab shows it as an
 * error card there); the rail and the "To" select leave it out.
 */
export function rosterGroups(
  agents: AgentCard[],
  teams: TeamView[],
  { keepBroken = false }: { keepBroken?: boolean } = {},
): RosterGroup[] {
  const byId = new Map(agents.map((a) => [a.id, a]));
  const used = new Set<string>();
  const groups: RosterGroup[] = teams.map((team) => {
    const own = team.members.flatMap((id) => {
      const a = byId.get(id);
      return a && (keepBroken || !a.error) ? [a] : [];
    });
    for (const a of own) used.add(a.id);
    return { team, agents: own };
  });
  groups.push({ agents: agents.filter((a) => !used.has(a.id)) });
  return groups.filter((g) => g.agents.length > 0);
}

/** "Software development — team:dev (lead: lead)". */
export const teamLabel = (t: TeamView) =>
  `${t.name} — team:${t.id} (lead: ${t.lead})`;

export type Option = { value: string; label: string };
export type RecipientOptions = {
  teams: Option[];
  groups: { label: string; options: Option[] }[];
};

/** What the "To" select offers: each team, then the agents grouped like the roster. */
export function recipientOptions(
  agents: AgentCard[],
  teams: TeamView[],
): RecipientOptions {
  return {
    teams: teams.map((t) => ({ value: `team:${t.id}`, label: teamLabel(t) })),
    groups: rosterGroups(
      agents.filter((a) => !a.error),
      teams,
    ).map((g) => ({
      label: g.team?.name ?? "No team",
      options: g.agents.map((a) => ({ value: a.id, label: a.id })),
    })),
  };
}

/** A team's name for `team:<id>`; an agent id or an unknown team stays as it is. */
export function targetName(value: string, teams: TeamView[]): string {
  if (!value.startsWith("team:")) return value;
  return teams.find((t) => `team:${t.id}` === value)?.name ?? value;
}

/**
 * The human's choice, else the last recipient, else the first agent. Teams are
 * offered, never chosen silently.
 */
export function pickTarget(
  chosen: string,
  fallback: string | undefined,
  options: RecipientOptions,
): string {
  const valid = new Set([
    ...options.teams.map((o) => o.value),
    ...options.groups.flatMap((g) => g.options.map((o) => o.value)),
  ]);
  if (valid.has(chosen)) return chosen;
  if (fallback && valid.has(fallback)) return fallback;
  return options.groups[0]?.options[0]?.value ?? "";
}

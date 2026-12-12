// The team block of an agent's instructions (ADR 0096): the lead sees its team,
// charter and members; a member sees one line. Built by `Agent.load()` from the
// folders on every turn, so an edit to `team.md` applies on the next turn.
import type { Team } from "../domain/team.ts";
import type { AgentId } from "../domain/types.ts";

/** The block for `self`, a member of `team`; `describe` gives a member's description. */
export function teamContext(
  team: Team,
  self: AgentId,
  describe: (id: AgentId) => string | undefined,
): string {
  const address = `team:${team.id}`;
  if (self !== team.lead) {
    return `## Your team\nYou are in ${team.name} (\`${address}\`); its lead is \`${team.lead}\`.`;
  }
  const members = team.members
    .filter((m) => m !== self)
    .map((m) => {
      const text = describe(m);
      return text ? `- \`${m}\`: ${text}` : `- \`${m}\``;
    });
  return [
    `## Your team: ${team.name} (${address})`,
    `You lead this team: what is addressed to \`${address}\` comes to you. Hand each step to a member with create_task.`,
    "",
    team.charter.trim(),
    "",
    "Members:",
    ...members,
  ].join("\n");
}

/** What `channel: false` of a `team.md` or an `agent.md` says. */
export interface ChannelSettingReader {
  /** Whether the agent reads and posts. */
  takesPart(agent: string): boolean;
  /** Whether the tasks of the team's lead open a channel. */
  opensChannel(teamId: string): boolean;
}

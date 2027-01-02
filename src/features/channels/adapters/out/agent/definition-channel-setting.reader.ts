import type { FindAgentPort } from "../../../../../core/agent/ports/in/find-agent.port.ts";
import type { LoadTeamsPort } from "../../../../../core/agent/ports/in/load-teams.port.ts";
import { FindAgentQuery } from "../../../../../core/agent/queries/find-agent/find-agent.query.ts";
import { LoadTeamsQuery } from "../../../../../core/agent/queries/load-teams/load-teams.query.ts";
import type { ChannelSpec } from "../../../domain/model/channel-setting.ts";
import type { ChannelSettingReader } from "../../../ports/out/channel-setting.reader.ts";

/**
 * `channel:` as the definitions say it now. An agent or team that cannot be
 * read has the default, true: a broken agent runs no turn anyway.
 */
export class DefinitionChannelSettingReader implements ChannelSettingReader {
  constructor(
    private readonly findAgent: FindAgentPort,
    private readonly loadTeams: LoadTeamsPort,
  ) {}

  takesPart(agent: string): boolean {
    const spec: ChannelSpec | null = this.findAgent.execute(
      new FindAgentQuery(agent),
    );
    return spec?.channel !== false;
  }

  opensChannel(teamId: string): boolean {
    const { teams } = this.loadTeams.execute(new LoadTeamsQuery());
    return teams.find((t) => t.id === teamId)?.fields?.channel !== false;
  }
}

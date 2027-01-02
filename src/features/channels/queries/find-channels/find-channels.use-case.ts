// `find-channels`: the channels an instance is in and who else is in them. The
// first one is where it posts. Writes nothing. Runs come with C4.
import type { ListTeamsPort } from "../../../../core/agent/ports/in/list-teams.port.ts";
import { ListTeamsQuery } from "../../../../core/agent/queries/list-teams/list-teams.query.ts";
import type { Task } from "../../../../core/task/domain/model/task.ts";
import type { FindTaskChainPort } from "../../../../core/task/ports/in/find-task-chain.port.ts";
import type { ListSubtasksPort } from "../../../../core/task/ports/in/list-subtasks.port.ts";
import { FindTaskChainQuery } from "../../../../core/task/queries/find-task-chain/find-task-chain.query.ts";
import { ListSubtasksQuery } from "../../../../core/task/queries/list-subtasks/list-subtasks.query.ts";
import { Channel } from "../../domain/model/channel.ts";
import {
  channelOwners,
  type Membership,
} from "../../domain/model/membership.ts";
import type { FindChannelsPort } from "../../ports/in/find-channels.port.ts";
import type { ChannelSettingReader } from "../../ports/out/channel-setting.reader.ts";
import type { FindChannelsQuery } from "./find-channels.query.ts";

export class FindChannelsUseCase implements FindChannelsPort {
  constructor(
    private readonly findTaskChain: FindTaskChainPort,
    private readonly listSubtasks: ListSubtasksPort,
    private readonly listTeams: ListTeamsPort,
    private readonly settings: ChannelSettingReader,
  ) {}

  execute({ taskId }: FindChannelsQuery): Membership {
    const chain =
      taskId === null
        ? []
        : this.findTaskChain.execute(new FindTaskChainQuery(taskId));
    const self = chain[0];
    if (!self || !this.settings.takesPart(self.agent)) return { channels: [] };
    const leads = new Set(
      this.listTeams
        .execute(new ListTeamsQuery([], false))
        .filter((team) => this.settings.opensChannel(team.id))
        .map((team) => team.lead),
    );
    const opens = (task: Task) => leads.has(task.agent);
    return {
      channels: channelOwners(chain, opens).map((owner) => ({
        channel: Channel.of({ kind: "task", taskId: owner.id }),
        owner,
        ownsChannel: owner.id === self.id,
        members: [owner, ...this.below(owner, opens)],
      })),
    };
  }

  /** The tasks under `task`; those under one that opens a channel are in that. */
  private below(task: Task, opens: (task: Task) => boolean): Task[] {
    return this.listSubtasks
      .execute(new ListSubtasksQuery(task.id))
      .flatMap((child) => [
        child,
        ...(opens(child) ? [] : this.below(child, opens)),
      ]);
  }
}

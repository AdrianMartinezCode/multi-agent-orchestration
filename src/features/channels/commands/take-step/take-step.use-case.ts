// `take-step`: what the next step adds for an instance, from one of its channels,
// and stores that it was given.
import { stepText } from "../../domain/model/channel-text.ts";
import type { JoinedChannel } from "../../domain/model/membership.ts";
import {
  type NextStep,
  nextStep,
  type ReadState,
} from "../../domain/model/pending.ts";
import { readerOf } from "../../domain/model/reader.ts";
import type { FindChannelsPort } from "../../ports/in/find-channels.port.ts";
import type { StepText, TakeStepPort } from "../../ports/in/take-step.port.ts";
import type { ChannelRepository } from "../../ports/out/channel.repository.ts";
import { FindChannelsQuery } from "../../queries/find-channels/find-channels.query.ts";
import type { TakeStepCommand } from "./take-step.command.ts";

/** Another step of the instance stored first; after so often it is left. */
const ATTEMPTS = 3;

type Candidate = {
  readonly channelId: string;
  readonly stored: ReadState | null;
  readonly step: NextStep;
};

/** The order of the rows of "When an instance reads". */
function row({ stored, step }: Candidate): number {
  if (stored?.delivery != null && step.addition.kind === "full") return 0;
  return { full: 1, line: 2, replies: 3 }[step.addition.kind];
}

export class TakeStepUseCase implements TakeStepPort {
  constructor(
    private readonly findChannels: FindChannelsPort,
    private readonly channels: Pick<
      ChannelRepository,
      "messages" | "readState" | "saveReadState"
    >,
  ) {}

  async execute(command: TakeStepCommand): Promise<StepText | null> {
    const { taskId } = command;
    if (taskId === null) return null;
    const { channels } = this.findChannels.execute(
      new FindChannelsQuery(taskId),
    );
    for (let attempt = 0; attempt < ATTEMPTS; attempt += 1) {
      const found: Candidate[] = [];
      for (const joined of channels) {
        const candidate = await this.stepIn(joined, taskId, command);
        if (candidate) found.push(candidate);
      }
      const [best] = found.sort((a, b) => row(a) - row(b));
      if (!best) return null;
      const { channelId, stored, step } = best;
      if (
        await this.channels.saveReadState(channelId, taskId, step.read, stored)
      ) {
        return { channelId, text: stepText(channelId, step.addition) };
      }
    }
    return null;
  }

  private async stepIn(
    joined: JoinedChannel,
    taskId: string,
    { at }: TakeStepCommand,
  ): Promise<Candidate | null> {
    const channelId = joined.channel.id;
    // The state first: a step stored in between then fails the compare-and-set.
    const stored = await this.channels.readState(channelId, taskId);
    const messages = await this.channels.messages(channelId);
    if (messages.length === 0) return null;
    const step = nextStep(readerOf(taskId, joined), at, stored, messages);
    return step ? { channelId, stored, step } : null;
  }
}

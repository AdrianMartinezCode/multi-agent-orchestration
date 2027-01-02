// The tool `channel` of a turn: post, reply, read and thread. A server option
// says which agents have it, and only a turn whose task has a channel sees it.

import type { ChainContext } from "../../../../../core/engine/tool-call/interceptor.ts";
import { Task } from "../../../../../core/task/domain/model/task.ts";
import type { AnyFeatureTool, FeatureAction } from "../../../../types.ts";
import { PostMessageCommand } from "../../../commands/post-message/post-message.command.ts";
import { ReadChannelCommand } from "../../../commands/read-channel/read-channel.command.ts";
import { ChannelRefusedError } from "../../../domain/errors/channel-refused.error.ts";
import { postedText, readText } from "../../../domain/model/channel-text.ts";
import type { JoinedChannel } from "../../../domain/model/membership.ts";
import { FindChannelsQuery } from "../../../queries/find-channels/find-channels.query.ts";

type FieldType = "text" | "number" | "flag";
type Field = { type: FieldType; required?: true };
type Op = "post" | "reply" | "read" | "thread";

const CHANNEL: Field = { type: "text" };
const TEXT: Field = { type: "text", required: true };
const NUMBER: Field = { type: "number", required: true };

const FIELDS: Readonly<Record<Op, Readonly<Record<string, Field>>>> = {
  post: { text: TEXT, channel: CHANNEL },
  reply: { to: NUMBER, text: TEXT, channel: CHANNEL },
  read: { all: { type: "flag" }, channel: CHANNEL },
  thread: { id: NUMBER, channel: CHANNEL },
};

const OPS = Object.keys(FIELDS).join(", ");

const TYPES: Record<
  FieldType,
  { expected: string; fits: (value: unknown) => boolean }
> = {
  text: {
    expected: "a non-empty string",
    fits: (v) => typeof v === "string" && v.trim() !== "",
  },
  number: {
    expected: "the number of a message, 1 or more",
    fits: (v) => Number.isInteger(v) && (v as number) > 0,
  },
  flag: {
    expected: "a boolean, true or false",
    fits: (v) => typeof v === "boolean",
  },
};

type ChannelAction = {
  kind: "channel";
  op: Op;
  text?: string;
  to?: number;
  id?: number;
  all?: boolean;
  channel?: string;
  /** What the gate is told of the channel; set before it is asked. */
  owner?: string;
  ownerAgent?: string;
  tainted?: boolean;
};

const asChannel = (action: FeatureAction) => action as unknown as ChannelAction;
const asFeature = (action: ChannelAction) => action as unknown as FeatureAction;

/** The action of a call, or every problem of its arguments at once. */
function readCall({
  action,
  ...args
}: Record<string, unknown>): { action: FeatureAction } | { error: string } {
  if (typeof action !== "string" || !Object.hasOwn(FIELDS, action)) {
    return { error: `\`action\` must be one of: ${OPS}.` };
  }
  const fields = FIELDS[action as Op];
  const problems: string[] = [];
  const values: Record<string, unknown> = {};
  // A `null` is how some models leave a field out.
  const given = Object.entries(args).filter(([, v]) => v !== null);
  for (const [key, value] of given) {
    const field = Object.hasOwn(fields, key) ? fields[key] : undefined;
    if (!field) {
      problems.push(`\`${key}\`: \`${action}\` does not take it.`);
    } else if (!TYPES[field.type].fits(value)) {
      problems.push(`\`${key}\` must be ${TYPES[field.type].expected}.`);
    } else values[key] = value;
  }
  for (const [key, { required }] of Object.entries(fields)) {
    if (required && !given.some(([name]) => name === key)) {
      problems.push(`\`${action}\` needs \`${key}\`.`);
    }
  }
  if (problems.length > 0) {
    const takes = Object.keys(fields).map((f) => `\`${f}\``);
    return {
      error: `${problems.join("\n")}\n\`${action}\` takes: ${takes.join(", ")}.`,
    };
  }
  const made = { kind: "channel", op: action as Op, ...values } as const;
  return { action: asFeature(made) };
}

const channelsOf = (
  ctx: ChainContext,
  taskId: string | null,
): readonly JoinedChannel[] =>
  ctx.features.channels.find.execute(new FindChannelsQuery(taskId)).channels;

/** `peek` asks what would be given, and stores nothing. */
function read(ctx: ChainContext, action: ChannelAction, peek: boolean) {
  const { op, id, all, channel } = action;
  return ctx.features.channels.read.execute(
    new ReadChannelCommand(
      Task.idOf(ctx.trigger.thread),
      // The context of what is read: the message that started the turn.
      ctx.trigger.id,
      {
        ...(channel !== undefined && { channel }),
        ...(op === "thread" && id !== undefined && { thread: id }),
        ...(all && { all }),
        ...(peek && { peek }),
      },
    ),
  );
}

// The last message each kind of read gave in a turn. `outgoing` is the buffer
// that one turn has for all its calls, so it stands for the turn.
const givenInTurn = new WeakMap<object, Map<string, number>>();

/** Whether the turn has not had `newest` from this read yet. */
function isNew(turn: object, key: string, newest: number): boolean {
  const given = givenInTurn.get(turn) ?? new Map<string, number>();
  givenInTurn.set(turn, given);
  if (newest <= (given.get(key) ?? 0)) return false;
  given.set(key, newest);
  return true;
}

async function post(ctx: ChainContext, action: ChannelAction): Promise<string> {
  const taskId = Task.idOf(ctx.trigger.thread);
  if (!taskId) throw new ChannelRefusedError("This task has no channel.");
  const { text = "", to, channel } = action;
  const posted = await ctx.features.channels.post.execute(
    new PostMessageCommand(
      {
        taskId,
        tainted: ctx.thread.tainted ?? false,
        trigger: ctx.trigger.id,
      },
      text,
      {
        ...(to !== undefined && { replyTo: to }),
        ...(channel !== undefined && { channel }),
      },
      ctx.taskOps.flatMap((change) =>
        change.op === "create"
          ? [{ taskId: change.id, agent: change.agent }]
          : [],
      ),
    ),
  );
  return postedText(posted);
}

export const CHANNEL_TOOL: AnyFeatureTool = {
  name: "channel",
  kind: "channel",
  description:
    "A channel holds the messages of the agents of one piece of work; all of them can read it. Post or reply, read what is pending, or open a thread. Messages go by their number. Nobody waits on a channel.",
  inputSchema: {
    type: "object",
    properties: {
      action: { type: "string", enum: Object.keys(FIELDS) },
      text: {
        type: "string",
        description: "post, reply: the message; its first line is the headline",
      },
      to: { type: "integer", minimum: 1, description: "reply: to this number" },
      id: { type: "integer", minimum: 1, description: "thread: its number" },
      all: { type: "boolean", description: "read: the whole channel" },
      channel: {
        type: "string",
        description: "Only for another channel than your usual one",
      },
    },
    required: ["action"],
  },
  optIn: true,
  offeredIn(_, { agent, thread }, useCases) {
    const taskId = Task.idOf(thread);
    if (!taskId) return false;
    const found = useCases.channels?.find.execute(
      new FindChannelsQuery(taskId),
    );
    // Another agent that writes in the thread of a task is not its instance.
    return !!found?.channels.some(({ members }) =>
      members.some((task) => task.id === taskId && task.agent === agent),
    );
  },
  toAction: (call) => readCall(call.args),
  async prepare(action, ctx) {
    const asked = asChannel(action);
    const joined = channelsOf(ctx, Task.idOf(ctx.trigger.thread));
    const numbered = asked.op === "reply" || asked.op === "thread";
    if (numbered && !asked.channel && joined.length > 1) {
      const names = joined.map(({ channel }) => channel.id).join(" or ");
      return {
        error: `This task is in ${joined.length} channels, and each numbers its own messages: give \`channel\` as ${names}.`,
      };
    }
    const target = asked.channel
      ? joined.find(({ channel }) => channel.id === asked.channel)
      : joined[0];
    const reads = asked.op === "read" || asked.op === "thread";
    const tainted =
      !!target && reads && (await read(ctx, asked, true)).tainted.length > 0;
    return {
      action: asFeature({
        ...asked,
        ...(target && {
          owner: target.owner.id,
          ownerAgent: target.owner.agent,
        }),
        tainted,
      }),
    };
  },
  term(action) {
    const {
      op,
      owner = "none",
      ownerAgent = "none",
      tainted,
    } = asChannel(action);
    return ["channel", op, [owner, ownerAgent, tainted ? "tainted" : "clean"]];
  },
  async execute(action, ctx) {
    const asked = asChannel(action);
    if (asked.op === "post" || asked.op === "reply") return post(ctx, asked);
    const { channelId, messages } = await read(ctx, asked, false);
    const others = channelsOf(ctx, Task.idOf(ctx.trigger.thread))
      .map(({ channel }) => channel.id)
      .filter((id) => id !== channelId);
    const key = [channelId, asked.op, asked.id, asked.all].join(" ");
    const newest = messages.at(-1)?.seq ?? 0;
    return readText(channelId, {
      messages: isNew(ctx.outgoing, key, newest) ? messages : [],
      whole: asked.all === true,
      others,
    });
  },
};

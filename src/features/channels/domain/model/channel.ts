// A channel is a shared place where the instances of one piece of work post
// messages that all of them can read.

/** What a channel belongs to: one piece of work. */
export type ChannelOwner =
  | { readonly kind: "task"; readonly taskId: string }
  | { readonly kind: "run"; readonly runId: string };

export type Channel = {
  readonly id: string;
  readonly owner: ChannelOwner;
};

/** An agent working on one task, as one channel sees it. */
export type Instance = {
  readonly taskId: string;
  readonly agent: string;
  /** Its task owns the channel, or is the owner task of the run that does. */
  readonly ownsChannel: boolean;
};

export const Channel = {
  /** The id follows from the owner, so one owner cannot get a second channel. */
  of(owner: ChannelOwner): Channel {
    const id = owner.kind === "task" ? owner.taskId : owner.runId;
    return { id: `${owner.kind}:${id}`, owner };
  },
};

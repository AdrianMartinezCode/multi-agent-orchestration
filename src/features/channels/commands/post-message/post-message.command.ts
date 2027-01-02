/** The turn that posts. */
export type Author = {
  readonly taskId: string;
  readonly tainted: boolean;
  /** The message that started the turn. */
  readonly trigger: string;
};

export class PostMessageCommand {
  constructor(
    readonly by: Author,
    readonly text: string,
    /** `replyTo` is the number of a message; `channel` a channel id. */
    readonly to: {
      readonly replyTo?: number;
      readonly channel?: string;
    } = {},
    /** The tasks made in this turn, which are not stored yet. */
    readonly created: readonly {
      readonly taskId: string;
      readonly agent: string;
    }[] = [],
  ) {}
}

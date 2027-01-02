/** `read` and `thread`. A command, since it stores what was read. */
export class ReadChannelCommand {
  constructor(
    readonly taskId: string | null,
    /** The message that started the turn that reads. */
    readonly trigger: string,
    readonly what: {
      /** A channel id; without it, the one the instance posts to. */
      readonly channel?: string;
      /** The number of a message: its post with the replies. */
      readonly thread?: number;
      /** Every message, not only what is pending; the newest ones when long. */
      readonly all?: boolean;
      /** Only say what would be given: nothing is stored as read. */
      readonly peek?: boolean;
    } = {},
  ) {}
}

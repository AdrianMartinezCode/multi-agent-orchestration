/** `read` and `thread`. A command, since it stores what was read. */
export class ReadChannelCommand {
  constructor(
    readonly taskId: string | null,
    readonly context: string,
    readonly what: {
      /** A channel id; without it, the one the instance posts to. */
      readonly channel?: string;
      /** The number of a message: its post with the replies. */
      readonly thread?: number;
      /** Every message, not only what is pending. */
      readonly all?: boolean;
    } = {},
  ) {}
}

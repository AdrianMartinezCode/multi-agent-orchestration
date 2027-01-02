export class FindChannelsQuery {
  /** Null: a conversation without a task, which has no channel. */
  constructor(readonly taskId: string | null) {}
}

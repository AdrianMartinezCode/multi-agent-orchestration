// Channels in SQLite. A post is one immediate transaction, so its number is taken
// with the write lock held and the limits count what is stored.
import type Database from "better-sqlite3";
import {
  type ChannelMessage,
  checkRoom,
  type Posted,
} from "../../../domain/model/channel-message.ts";
import type { ReadState } from "../../../domain/model/pending.ts";
import type {
  ChannelRepository,
  MessagePage,
  NewPost,
  StoredPost,
  StoredReadState,
} from "../../../ports/out/channel.repository.ts";

type MessageRow = {
  id: string;
  channel_id: string;
  seq: number;
  reply_to: string | null;
  author_task_id: string;
  author_agent: string;
  text: string;
  tainted: number;
  created_at: string;
};

type ReadRow = {
  task_id: string;
  context: string;
  given: number;
  before_seq: number;
  shown: number;
  replies: number;
  replies_read: number;
  delivery: number | null;
  line_turn: string | null;
  line_tool_call: number | null;
};

const MESSAGE_COLUMNS = `id, channel_id, seq, reply_to, author_task_id,
  author_agent, text, tainted, created_at`;

const READ_COLUMNS = `task_id, context, given, before_seq, shown, replies,
  replies_read, delivery, line_turn, line_tool_call`;

const toMessage = (row: MessageRow): ChannelMessage => ({
  id: row.id,
  channelId: row.channel_id,
  seq: row.seq,
  replyTo: row.reply_to,
  authorTaskId: row.author_task_id,
  authorAgent: row.author_agent,
  text: row.text,
  tainted: row.tainted === 1,
  createdAt: row.created_at,
});

const toState = (row: ReadRow): ReadState => ({
  context: row.context,
  given: row.given,
  before: row.before_seq,
  shown: row.shown,
  replies: row.replies,
  repliesRead: row.replies_read,
  delivery: row.delivery,
  line:
    row.line_turn === null || row.line_tool_call === null
      ? null
      : { turn: row.line_turn, toolCall: row.line_tool_call },
});

/** The values of a state, in the order of the columns after `task_id`. */
const stateValues = (state: ReadState) => [
  state.context,
  state.given,
  state.before,
  state.shown,
  state.replies,
  state.repliesRead,
  state.delivery,
  state.line?.turn ?? null,
  state.line?.toolCall ?? null,
];

export class SqliteChannelRepository implements ChannelRepository {
  constructor(private readonly db: Database.Database) {}

  async post(post: NewPost): Promise<StoredPost> {
    return this.db.transaction(() => this.store(post)).immediate();
  }

  async messages(
    channelId: string,
    page: MessagePage = {},
  ): Promise<readonly ChannelMessage[]> {
    const rows = this.db
      .prepare(
        `SELECT ${MESSAGE_COLUMNS} FROM channel_messages
          WHERE channel_id = ? AND seq > ? ORDER BY seq LIMIT ?`,
      )
      .all(channelId, page.after ?? 0, page.limit ?? -1) as MessageRow[];
    return rows.map(toMessage);
  }

  async readState(
    channelId: string,
    taskId: string,
  ): Promise<ReadState | null> {
    const row = this.db
      .prepare(
        `SELECT ${READ_COLUMNS} FROM channel_reads
          WHERE channel_id = ? AND task_id = ?`,
      )
      .get(channelId, taskId) as ReadRow | undefined;
    return row === undefined ? null : toState(row);
  }

  async readStates(channelId: string): Promise<readonly StoredReadState[]> {
    const rows = this.db
      .prepare(
        `SELECT ${READ_COLUMNS} FROM channel_reads
          WHERE channel_id = ? ORDER BY task_id`,
      )
      .all(channelId) as ReadRow[];
    return rows.map((row) => ({ taskId: row.task_id, state: toState(row) }));
  }

  async saveReadState(
    channelId: string,
    taskId: string,
    next: ReadState,
    was: ReadState | null,
  ): Promise<boolean> {
    const { changes } =
      was === null
        ? this.db
            .prepare(
              `INSERT INTO channel_reads (channel_id, ${READ_COLUMNS})
               SELECT ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?
WHERE NOT EXISTS (SELECT 1 FROM channel_reads
                  WHERE channel_id = ? AND task_id = ?)`,
            )
            .run(channelId, taskId, ...stateValues(next), channelId, taskId)
        : this.db
            .prepare(
              `UPDATE channel_reads
                  SET context = ?, given = ?, before_seq = ?, shown = ?,
                      replies = ?, replies_read = ?, delivery = ?,
                      line_turn = ?, line_tool_call = ?
                WHERE channel_id = ? AND task_id = ? AND context = ?
                  AND given = ? AND before_seq = ? AND shown = ?
                  AND replies = ? AND replies_read = ? AND delivery IS ?
                  AND line_turn IS ?
                  AND line_tool_call IS ?`,
            )
            .run(...stateValues(next), channelId, taskId, ...stateValues(was));
    return changes === 1;
  }

  private store({ channel, message, trigger }: NewPost): StoredPost {
    const earlier = this.db
      .prepare(
        `SELECT ${MESSAGE_COLUMNS} FROM channel_messages
          WHERE channel_id = ? AND author_task_id = ? AND trigger_id = ?
            AND coalesce(reply_to, '') = coalesce(?, '') AND text = ?`,
      )
      .get(
        channel.id,
        message.authorTaskId,
        trigger,
        message.replyTo,
        message.text,
      ) as MessageRow | undefined;
    if (earlier !== undefined) {
      return { message: toMessage(earlier), repeated: true };
    }
    checkRoom(message, this.posted(channel.id, message.authorTaskId));

    const { owner } = channel;
    this.db
      .prepare(
        `INSERT INTO channels (id, owner_kind, owner_id, opened_at)
         SELECT ?, ?, ?, ?
          WHERE NOT EXISTS (SELECT 1 FROM channels WHERE id = ?)`,
      )
      .run(
        channel.id,
        owner.kind,
        owner.kind === "task" ? owner.taskId : owner.runId,
        message.createdAt,
        channel.id,
      );
    const seq = this.db
      .prepare(
        `SELECT coalesce(max(seq), 0) + 1 FROM channel_messages
          WHERE channel_id = ?`,
      )
      .pluck()
      .get(channel.id) as number;
    const stored: ChannelMessage = { ...message, channelId: channel.id, seq };
    this.db
      .prepare(
        `INSERT INTO channel_messages (${MESSAGE_COLUMNS}, trigger_id)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      )
      .run(
        stored.id,
        stored.channelId,
        stored.seq,
        stored.replyTo,
        stored.authorTaskId,
        stored.authorAgent,
        stored.text,
        stored.tainted ? 1 : 0,
        stored.createdAt,
        trigger,
      );
    return { message: stored, repeated: false };
  }

  private posted(channelId: string, taskId: string): Posted {
    return this.db
      .prepare(
        `SELECT
           (SELECT count(*) FROM channel_messages
             WHERE author_task_id = @taskId AND reply_to IS NULL) AS taskPosts,
           (SELECT count(*) FROM channel_messages
             WHERE author_task_id = @taskId AND reply_to IS NOT NULL)
             AS taskReplies,
           (SELECT count(*) FROM channel_messages
             WHERE channel_id = @channelId AND reply_to IS NULL) AS channelPosts`,
      )
      .get({ channelId, taskId }) as Posted;
  }
}

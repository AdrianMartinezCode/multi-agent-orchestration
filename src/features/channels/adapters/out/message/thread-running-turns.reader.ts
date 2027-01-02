// A turn runs while a message of the task's thread is claimed.
import type { ListThreadMessagesPort } from "../../../../../core/message/ports/in/list-thread-messages.port.ts";
import { ListThreadMessagesQuery } from "../../../../../core/message/queries/list-thread-messages/list-thread-messages.query.ts";
import { Task } from "../../../../../core/task/domain/model/task.ts";
import type { RunningTurnsReader } from "../../../ports/out/running-turns.reader.ts";

export class ThreadRunningTurnsReader implements RunningTurnsReader {
  constructor(private readonly listThreadMessages: ListThreadMessagesPort) {}

  runsTurn(taskId: string): boolean {
    return this.messagesOf(taskId).some(
      (message) => message.status === "claimed",
    );
  }

  attemptOf(taskId: string, messageId: string): number {
    const found = this.messagesOf(taskId).find(({ id }) => id === messageId);
    return found?.attempts ?? 0;
  }

  private messagesOf(taskId: string) {
    return this.listThreadMessages.execute(
      new ListThreadMessagesQuery(Task.threadOf(taskId)),
    );
  }
}

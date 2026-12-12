// Shared setup for tests about pending approvals and questions in task trees.

import type { Store } from "../src/ports/store/store.ts";
import type { Caller } from "../src/ports/store/task.ts";

/** A working task, with no message queued: it waits on the human. */
export function waitingTask(
  store: Store,
  id: string,
  by: Caller,
  parent?: string,
) {
  store.tasks.create({
    id,
    agent: `agent-${id}`,
    requestedBy: by,
    input: "work",
    ...(parent && { parentTaskId: parent, replyThread: `task:${parent}` }),
  });
  return store.tasks.setState(id, "working");
}

/** A pending approval in `thread`, asked by a turn on a finished message. */
export function pendingApproval(
  store: Store,
  thread: string,
  agent = "worker",
) {
  return store.approvals.request({
    agent,
    thread,
    messageId: `m-${thread}`,
    action: "tool:Bash",
    args: { command: "git push" },
    key: `key-${thread}-${agent}`,
    rule: "test_ask/0",
  }).approval;
}

export function pendingQuestion(store: Store, thread: string, id = "q1") {
  return store.questions.add({
    id,
    agent: "worker",
    thread,
    messageId: `m-${thread}`,
    question: "Which one?",
    options: [],
    multiple: false,
  });
}

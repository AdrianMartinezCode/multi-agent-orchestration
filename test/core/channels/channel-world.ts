import type { Task } from "../../../src/core/task/domain/model/task.ts";
import { aTask } from "../fakes/a-task.ts";
import { InMemoryChannelRepository } from "../fakes/in-memory-channel.repository.ts";

export const CHANNEL = "task:lead";

/** The next `times` stores of a read state report that the state moved. */
export function refuseReadStates(
  repo: InMemoryChannelRepository,
  times: number,
) {
  const save = repo.saveReadState.bind(repo);
  let left = times;
  repo.saveReadState = async (...args) => {
    if (left > 0) {
      left -= 1;
      return false;
    }
    return save(...args);
  };
}

/**
 * `lead` (boss, leads `crew`) has the children `a` (worker), `b` (writer) and
 * `sub` (head, leads `inner`), which has the child `leaf` (worker).
 */
export function channelWorld() {
  const tasks = new Map<string, Task>();
  const parents = new Map<string, string>();
  const add = (id: string, agent: string, parent?: string) => {
    tasks.set(id, aTask({ id, agent }));
    if (parent) parents.set(id, parent);
  };
  add("lead", "boss");
  add("a", "worker", "lead");
  add("b", "writer", "lead");
  add("sub", "head", "lead");
  add("leaf", "worker", "sub");

  const out = new Set<string>();
  const closed = new Set<string>();
  const agents = new Set(["boss", "worker", "writer", "head", "spare"]);
  const team = (id: string, lead: string, members: string[]) => ({
    id,
    name: id,
    description: "",
    lead,
    members,
    acceptsTasks: true,
  });
  const teams = [
    team("crew", "boss", ["worker", "writer", "head"]),
    team("inner", "head", ["worker"]),
  ];

  const findTaskChain = {
    execute({ id }: { id: string }): Task[] {
      const chain: Task[] = [];
      for (let at: string | undefined = id; at; at = parents.get(at)) {
        const task = tasks.get(at);
        if (task) chain.push(task);
      }
      return chain;
    },
  };
  const listSubtasks = {
    execute: ({ taskId }: { taskId: string }): Task[] =>
      [...tasks.values()].filter((t) => parents.get(t.id) === taskId),
  };
  const listTeams = { execute: () => teams };
  const settings = {
    takesPart: (agent: string) => !out.has(agent),
    opensChannel: (teamId: string) => !closed.has(teamId),
  };
  const checkAgentExists = {
    execute: ({ id }: { id: string }) => agents.has(id),
  };
  const repo = new InMemoryChannelRepository();
  /** The tasks that have a turn running. */
  const running = new Set<string>();
  /** The attempt of each message that a test gives one. */
  const attempts = new Map<string, number>();
  const turns = {
    runsTurn: (id: string) => running.has(id),
    attemptOf: (_: string, message: string) => attempts.get(message) ?? 0,
  };

  /** Stores a message directly, past the use case that posts. */
  let count = 0;
  const seed = async (
    author: string,
    text: string,
    over: {
      replyTo?: string;
      tainted?: boolean;
      createdAt?: string;
      channel?: string;
    } = {},
  ) => {
    count += 1;
    const { channel = CHANNEL, ...fields } = over;
    const owner = channel === CHANNEL ? "lead" : channel.slice("task:".length);
    const { message } = await repo.post({
      channel: { id: channel, owner: { kind: "task", taskId: owner } },
      trigger: `seed-${count}`,
      message: {
        id: `m${count}`,
        channelId: channel,
        replyTo: null,
        authorTaskId: author,
        authorAgent: tasks.get(author)?.agent ?? "worker",
        text,
        tainted: false,
        createdAt: "2026-01-02T00:00:00.000Z",
        ...fields,
      },
    });
    return message;
  };

  const set = (id: string, over: Partial<Task>) => {
    const task = tasks.get(id);
    if (task) tasks.set(id, { ...task, ...over });
  };

  return {
    tasks,
    add,
    set,
    out,
    closed,
    findTaskChain,
    listSubtasks,
    listTeams,
    settings,
    checkAgentExists,
    repo,
    running,
    attempts,
    turns,
    seed,
  };
}

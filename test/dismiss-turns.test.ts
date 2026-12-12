// A turn that ends a task dismisses what waits on the human (ADR 0093).
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { FsAgent as Agent } from "../src/adapters/definitions/agents.ts";
import { createApp } from "../src/adapters/http/app.ts";
import { EventBus } from "../src/adapters/memory/event-bus.ts";
import { systemIds } from "../src/adapters/system/ids.ts";
import { commitTurn, type TurnCommit } from "../src/core/app/commit.ts";
import type { TaskOp } from "../src/core/app/tasks.ts";
import { modelTools, TOOL_SPECS } from "../src/core/app/tools.ts";
import { TurnRegistry } from "../src/core/app/turns.ts";
import type { LiveEvent } from "../src/core/domain/events.ts";
import { systemClock } from "./clock.ts";
import { Harness } from "./harness.ts";
import { prolog } from "./prolog.ts";
import { pendingApproval, pendingQuestion, waitingTask } from "./waits.ts";

let h: Harness;
let bus: EventBus;
let events: LiveEvent[];
beforeEach(() => {
  h = new Harness();
  bus = new EventBus();
  events = [];
  bus.subscribe((e) => events.push(e));
});
afterEach(() => h.cleanup());

const approval = (id: string) => h.store.approvals.get(id);
const state = (id: string) => h.store.tasks.get(id)?.state;
const decided = () =>
  events.flatMap((e) => (e.type === "approval_decided" ? [e.approval.id] : []));
const answered = () =>
  events.flatMap((e) =>
    e.type === "question_answered" ? [e.question.id] : [],
  );

/** A really claimed message in `task:t_a`, for `commitTurn` to complete. */
function claim(to: string) {
  h.store.enqueue({
    thread: "task:t_a",
    from: "agent-t_p",
    to,
    kind: "task",
    body: "work",
    hops: 0,
  });
  const message = h.store.claimNext();
  if (!message) throw new Error("no message");
  return message;
}

function commit(agent: string, extra: Partial<TurnCommit> = {}) {
  const trigger = claim(agent);
  commitTurn(
    h.store,
    { trigger, agent, output: "", toolCalls: [], outgoing: [], ...extra },
    bus,
  );
  return trigger;
}

const giveUp: TaskOp = {
  op: "update",
  taskId: "t_a",
  state: "failed",
  message: "gave up",
};

function granted(thread: string) {
  const a = pendingApproval(h.store, thread, "granter");
  h.store.approvals.decide(a.id, true);
  return a;
}

describe("a turn that fails its own task", () => {
  /** agent-t_p's task t_p → t_a, the one that gives up. */
  beforeEach(() => {
    waitingTask(h.store, "t_p", "human");
    waitingTask(h.store, "t_a", "agent-t_p", "t_p");
  });

  it("dismisses the thread's approvals and questions and still tells the caller", () => {
    const a = pendingApproval(h.store, "task:t_a");
    pendingQuestion(h.store, "task:t_a", "q1");
    const trigger = commit("agent-t_a", {
      taskOps: [giveUp],
      questions: [
        {
          id: "q2",
          agent: "agent-t_a",
          thread: "task:t_a",
          messageId: "m-task:t_a",
          question: "And now?",
          options: [],
          multiple: false,
        },
      ],
    });

    expect(h.store.get(trigger.id)?.status).toBe("done");
    expect(state("t_a")).toBe("failed");
    expect(approval(a.id)?.status).toBe("rejected");
    expect(h.store.questions.pending()).toEqual([]);
    expect(h.store.threadMessages("task:t_p")).toMatchObject([
      { from: "agent-t_a", to: "agent-t_p", status: "queued" },
    ]);
    expect(decided()).toContain(a.id);
    expect(answered()).toEqual(expect.arrayContaining(["q1", "q2"]));
    const cancelled = events.flatMap((e) =>
      e.type === "thread_cancelled" ? e.messageIds : [],
    );
    expect(cancelled).not.toContain(trigger.id);
  });

  it("voids an approved, unused grant", () => {
    const a = granted("task:t_a");
    commit("agent-t_a", { taskOps: [giveUp] });
    expect(h.store.approvals.grantFor(a.agent, a.key)).toBeNull();
  });

  it("cancels subtasks and rejects their approvals", () => {
    waitingTask(h.store, "t_b", "agent-t_a", "t_a");
    const a = pendingApproval(h.store, "task:t_b");
    commit("agent-t_a", { taskOps: [giveUp] });
    expect(state("t_b")).toBe("canceled");
    expect(approval(a.id)?.status).toBe("rejected");
  });

  it("cancels a subtask created after the failure in the same turn", () => {
    commit("agent-t_a", {
      taskOps: [
        giveUp,
        {
          op: "create",
          id: "t_new",
          agent: "helper",
          input: "more",
          requestedBy: "agent-t_a",
          parentTaskId: "t_a",
          replyThread: "task:t_a",
        },
      ],
    });
    expect(state("t_new")).toBe("canceled");
  });
});

describe("a task whose thread went quiet", () => {
  it("voids its grants and cancels what still runs below it", () => {
    waitingTask(h.store, "t_a", "external:term");
    waitingTask(h.store, "t_b", "agent-t_a", "t_a");
    h.store.tasks.setState("t_b", "completed");
    waitingTask(h.store, "t_c", "agent-t_b", "t_b");
    const a = granted("task:t_a");

    commit("helper");

    expect(state("t_a")).toBe("failed");
    expect(h.store.approvals.grantFor(a.agent, a.key)).toBeNull();
    expect(decided()).toContain(a.id);
    expect(state("t_c")).toBe("canceled");
  });
});

describe("agents' own tools", () => {
  it("offer neither list_approvals nor decide_approval", async () => {
    const agentsDir = join(h.root, "agents");
    const dir = join(agentsDir, "coder");
    mkdirSync(dir, { recursive: true });
    writeFileSync(
      join(dir, "agent.md"),
      "---\nroute: claude-code\nworkspace: repo\n---\nCode.\n",
    );
    const turns = new TurnRegistry(systemIds);
    const app = createApp({
      ids: systemIds,
      clock: systemClock,
      store: h.store,
      agentsDir,
      token: "page-token",
      port: 7777,
      events: bus,
      turns,
      ...prolog(agentsDir),
    });
    const agent = new Agent({ dir });
    const turn = turns.open({
      agent,
      message: claim("coder"),
      workdir: join(h.root, "worktree"),
    });
    const client = new Client({ name: "test", version: "0" });
    await client.connect(
      new StreamableHTTPClientTransport(new URL("http://127.0.0.1:7777/mcp"), {
        requestInit: { headers: { authorization: `Bearer ${turn.token}` } },
        fetch: async (url, init) => app.request(String(url), init),
      }),
    );
    const mcp = (await client.listTools()).tools;
    const native = [...TOOL_SPECS, ...modelTools(agent.load())];

    for (const list of [mcp, native]) {
      const names = list.map((t) => t.name);
      expect(names).toContain("send_message");
      expect(names).not.toContain("list_approvals");
      expect(names).not.toContain("decide_approval");
    }
  });
});

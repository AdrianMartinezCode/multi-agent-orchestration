// An outside session relays its human's answer; the human confirms it on the
// page (ADR 0144). Nothing the session can reach answers a question.
import { join } from "node:path";
import type { Hono } from "hono";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../src/adapters/http/app.ts";
import { EventBus } from "../src/adapters/memory/event-bus.ts";
import { systemIds } from "../src/adapters/system/ids.ts";
import type { LiveEvent } from "../src/core/domain/events.ts";
import { systemClock } from "./clock.ts";
import { Harness } from "./harness.ts";
import { prolog } from "./prolog.ts";
import { pendingApproval, waitingTask } from "./waits.ts";

let h: Harness;
let app: Hono;
let events: LiveEvent[];
let term: string;
beforeEach(() => {
  h = new Harness();
  const bus = new EventBus();
  events = [];
  bus.subscribe((e) => events.push(e));
  h.setup({ planner: [] });
  const agentsDir = join(h.root, "agents");
  app = createApp({
    ids: systemIds,
    clock: systemClock,
    store: h.store,
    agentsDir,
    token: "page-token",
    port: 7777,
    events: bus,
    ...prolog(agentsDir),
  });
  term = h.store.externals.add("term").token;
  waitingTask(h.store, "t_a", "external:term");
  waitingTask(h.store, "t_b", "agent-t_a", "t_a");
  waitingTask(h.store, "t_c", "agent-t_b", "t_b");
});
afterEach(() => h.cleanup());

const BASE = "http://127.0.0.1:7777";

/** One MCP request to /mcp/external; returns the parsed JSON-RPC result. */
async function mcp(method: string, params: unknown, bearer = term) {
  const res = await app.request(`${BASE}/mcp/external`, {
    method: "POST",
    headers: {
      "content-type": "application/json",
      accept: "application/json, text/event-stream",
      authorization: `Bearer ${bearer}`,
    },
    body: JSON.stringify({ jsonrpc: "2.0", id: 1, method, params }),
  });
  return ((await res.json()) as { result: Record<string, unknown> }).result;
}

/** Calls a tool; the parsed JSON, or the error text. */
async function tool(name: string, args: Record<string, unknown>) {
  const r = (await mcp("tools/call", { name, arguments: args })) as {
    isError?: boolean;
    content: { text: string }[];
  };
  const body = r.content[0]?.text ?? "";
  return r.isError ? body : (JSON.parse(body) as Record<string, unknown>);
}

/** A pending question with two options in `thread`. */
function ask(thread: string, id = "q1") {
  return h.store.questions.add({
    id,
    agent: "worker",
    thread,
    messageId: `m-${thread}`,
    question: "Ship it?",
    options: ["Yes", "No"],
    multiple: false,
  });
}

const types = (type: string) => events.filter((e) => e.type === type);

const page = (path: string, init: RequestInit = {}, bearer = "page-token") =>
  app.request(`${BASE}${path}`, {
    ...init,
    headers: {
      authorization: `Bearer ${bearer}`,
      "content-type": "application/json",
    },
  });

const confirm = (id: string, proposedAt: string, bearer?: string) =>
  page(
    `/api/questions/${id}/confirm`,
    { method: "POST", body: JSON.stringify({ proposedAt }) },
    bearer,
  );

describe("answer_question proposes (ADR 0144)", () => {
  it("stores a proposal, keeps the question pending and sends nothing", async () => {
    ask("task:t_c");
    const out = await tool("answer_question", {
      question_id: "q1",
      choices: ["Yes"],
    });
    expect(out).toEqual({
      id: "q1",
      status: "proposed",
      answer: "Yes",
      confirm_on: "/tasks/t_c",
    });
    const q = h.store.questions.get("q1");
    expect(q).toMatchObject({
      status: "pending",
      proposal: { by: "external:term", answer: "Yes", choices: ["Yes"] },
    });
    expect(h.store.threadMessages("task:t_c")).toEqual([]);
    expect(types("question_answered")).toEqual([]);
    expect(types("question_proposed")).toHaveLength(1);
  });

  it("a new proposal replaces the old one", async () => {
    ask("task:t_c");
    await tool("answer_question", { question_id: "q1", choices: ["Yes"] });
    await tool("answer_question", { question_id: "q1", choices: ["No"] });
    expect(h.store.questions.get("q1")).toMatchObject({
      status: "pending",
      proposal: { answer: "No" },
    });
    expect(h.store.threadMessages("task:t_c")).toEqual([]);
  });

  it("refuses a question outside the caller's tree, in a canceled task or in no task", async () => {
    waitingTask(h.store, "t_x", "external:other");
    ask("task:t_x", "q-out");
    ask("chat-1", "q-chat");
    ask("task:t_c", "q-end");
    h.store.tasks.setState("t_c", "canceled");
    for (const id of ["q-out", "q-chat", "q-end", "nope"]) {
      expect(
        await tool("answer_question", { question_id: id, choices: ["Yes"] }),
      ).toMatch(/no pending question/);
    }
    for (const id of ["q-out", "q-chat", "q-end"]) {
      expect(h.store.questions.get(id)?.proposal).toBeUndefined();
    }
    expect(types("question_proposed")).toEqual([]);
  });

  it("refuses an answer that does not fit, without storing it", async () => {
    ask("task:t_c");
    for (const args of [
      { choices: ["Maybe"] },
      { choices: ["Yes", "No"] },
      {},
      { choices: "Yes" },
    ]) {
      const out = await tool("answer_question", { question_id: "q1", ...args });
      expect(typeof out).toBe("string");
    }
    expect(h.store.questions.get("q1")?.proposal).toBeUndefined();
  });

  it("is listed for every caller, and no tool confirms", async () => {
    const { tools } = (await mcp("tools/list", {})) as {
      tools: { name: string }[];
    };
    const names = tools.map((t) => t.name);
    expect(names).toContain("answer_question");
    expect(names.filter((n) => n.includes("confirm"))).toEqual([]);
  });

  it("tells a caller who replies to a waiting task where the question is", async () => {
    ask("task:t_c");
    const out = await tool("reply_task", { task_id: "t_c", message: "Yes" });
    expect(out).toBe(
      "error: task t_c waits on a human question (q1); only the human can answer it, on the page or with `pnpm cli answer q1 <option>`; relay your human's own answer with answer_question q1, which they confirm on the page unless they trust this session's relays",
    );
  });
});

describe("reply_task to a working task (ADR 0146)", () => {
  it("queues the message when nothing waits on the human", async () => {
    const out = await tool("reply_task", { task_id: "t_c", message: "Go on" });
    expect(typeof out).toBe("object");
    expect(h.store.tasks.get("t_c")?.state).toBe("working");
    expect(
      h.store.tasks.events("t_c").filter((e) => e.type === "message"),
    ).toHaveLength(1);
    const queued = h.store.threadMessages("task:t_c");
    expect(queued).toHaveLength(1);
    expect(queued[0]).toMatchObject({ kind: "reply", body: "Go on" });
  });

  it("still refuses a task that waits on an approval", async () => {
    const a = pendingApproval(h.store, "task:t_c");
    const out = await tool("reply_task", { task_id: "t_c", message: "Yes" });
    expect(out).toBe(
      `error: task t_c waits on an approval (${a.id}); only the human decides it, on the page or with \`pnpm cli approve ${a.id}\``,
    );
    expect(h.store.threadMessages("task:t_c")).toEqual([]);
  });

  it("still refuses a task that waits on a question, even for a trusted caller", async () => {
    h.store.externals.setTrustAnswers("term", true);
    ask("task:t_c");
    const out = await tool("reply_task", { task_id: "t_c", message: "Yes" });
    expect(out).toMatch(/waits on a human question \(q1\)/);
    expect(h.store.threadMessages("task:t_c")).toEqual([]);
  });
});

describe("a trusted session's relay applies at once (ADR 0146)", () => {
  const relay = (choices: string[], id = "q1") =>
    tool("answer_question", { question_id: id, choices });

  it("only proposes when the human does not trust this caller", async () => {
    ask("task:t_c");
    expect(await relay(["Yes"])).toMatchObject({ status: "proposed" });
    expect(h.store.questions.get("q1")?.status).toBe("pending");
    expect(h.store.threadMessages("task:t_c")).toEqual([]);
  });

  it("answers at once, keeping the proposal and saying who relayed it", async () => {
    h.store.externals.setTrustAnswers("term", true);
    ask("task:t_c");
    const out = await relay(["Yes"]);
    expect(out).toEqual({ id: "q1", status: "answered", answer: "Yes" });
    expect(h.store.questions.get("q1")).toMatchObject({
      status: "answered",
      answer: "Yes",
      answeredBy: "relayed",
      proposal: { by: "external:term", answer: "Yes", choices: ["Yes"] },
    });
    const msgs = h.store.threadMessages("task:t_c");
    expect(msgs).toHaveLength(1);
    expect(msgs[0]).toMatchObject({ from: "human", to: "worker" });
    expect(msgs[0]?.body).toMatch(
      /: Yes \(relayed by external:term, trusted by the human setting\)$/,
    );
    expect(events.map((e) => e.type).filter((t) => t.startsWith("q"))).toEqual([
      "question_proposed",
      "question_answered",
    ]);
    expect(types("message_queued")).toHaveLength(1);
  });

  it("still refuses a question outside the caller's tree", async () => {
    h.store.externals.setTrustAnswers("term", true);
    waitingTask(h.store, "t_x", "external:other");
    ask("task:t_x");
    expect(await relay(["Yes"])).toMatch(/no pending question/);
    expect(h.store.questions.get("q1")).toMatchObject({ status: "pending" });
    expect(h.store.questions.get("q1")?.proposal).toBeUndefined();
    expect(h.store.threadMessages("task:t_x")).toEqual([]);
  });

  it("still refuses an option the agent did not offer", async () => {
    h.store.externals.setTrustAnswers("term", true);
    ask("task:t_c");
    expect(typeof (await relay(["Maybe"]))).toBe("string");
    expect(h.store.questions.get("q1")?.proposal).toBeUndefined();
    expect(h.store.questions.get("q1")?.status).toBe("pending");
    expect(h.store.threadMessages("task:t_c")).toEqual([]);
  });

  it("still refuses a question of a canceled task", async () => {
    h.store.externals.setTrustAnswers("term", true);
    ask("task:t_c");
    h.store.tasks.setState("t_c", "canceled");
    expect(await relay(["Yes"])).toMatch(/no pending question/);
    expect(h.store.threadMessages("task:t_c")).toEqual([]);
  });

  it("trusts one caller id: another's trust does not carry over", async () => {
    const other = h.store.externals.add("other").token;
    h.store.externals.setTrustAnswers("other", true);
    ask("task:t_c");
    expect(await relay(["Yes"])).toMatchObject({ status: "proposed" });
    expect(h.store.questions.get("q1")?.status).toBe("pending");
    // `other` trusted, but t_c is not in its trees: it cannot answer it either.
    const r = (await mcp(
      "tools/call",
      {
        name: "answer_question",
        arguments: { question_id: "q1", choices: ["Yes"] },
      },
      other,
    )) as { isError?: boolean };
    expect(r.isError).toBe(true);
    expect(h.store.questions.get("q1")?.status).toBe("pending");
  });

  it("takes revocation at once", async () => {
    h.store.externals.setTrustAnswers("term", true);
    h.store.externals.setTrustAnswers("term", false);
    ask("task:t_c");
    expect(await relay(["Yes"])).toMatchObject({ status: "proposed" });
    expect(h.store.questions.get("q1")?.status).toBe("pending");
  });

  it("is cleared when the caller is removed and added again", () => {
    h.store.externals.setTrustAnswers("term", true);
    expect(h.store.externals.get("term")?.trustsAnswers).toBe(true);
    h.store.externals.remove("term");
    h.store.externals.add("term");
    expect(h.store.externals.get("term")?.trustsAnswers).toBe(false);
  });

  it("leaves the page's confirm as the human's answer", async () => {
    ask("task:t_c");
    await relay(["Yes"]);
    const at = h.store.questions.get("q1")?.proposal?.at ?? "";
    h.store.externals.setTrustAnswers("term", true);
    expect((await confirm("q1", at)).status).toBe(200);
    expect(h.store.questions.get("q1")).toMatchObject({
      status: "answered",
      answeredBy: "human",
    });
    expect(h.store.threadMessages("task:t_c")[0]?.body).toMatch(
      /\(relayed by external:term, confirmed by the human\)$/,
    );
  });
});

describe("the human confirms on the page (ADR 0144)", () => {
  const propose = async (choice = "Yes") => {
    ask("task:t_c");
    await tool("answer_question", { question_id: "q1", choices: [choice] });
    const at = h.store.questions.get("q1")?.proposal?.at;
    if (!at) throw new Error("no proposal");
    return at;
  };

  it("answers with the proposal and tells the agent who relayed it", async () => {
    const at = await propose();
    const res = await confirm("q1", at);
    expect(res.status).toBe(200);
    expect(h.store.questions.get("q1")).toMatchObject({
      status: "answered",
      answer: "Yes",
      answeredBy: "human",
    });
    const [m] = h.store.threadMessages("task:t_c");
    expect(m).toMatchObject({ from: "human", to: "worker" });
    expect(m?.body).toMatch(
      /^Answer to your question q1 \("Ship it\?"\): Yes \(relayed by external:term, confirmed by the human\)$/,
    );
    expect(types("question_answered")).toHaveLength(1);
  });

  it("refuses with 409 when the proposal changed after the page loaded", async () => {
    const old = await propose("Yes");
    await new Promise((r) => setTimeout(r, 5));
    await tool("answer_question", { question_id: "q1", choices: ["No"] });
    expect((await confirm("q1", old)).status).toBe(409);
    expect(h.store.questions.get("q1")?.status).toBe("pending");
    expect(h.store.threadMessages("task:t_c")).toEqual([]);
  });

  it("is the page's alone: no token or a session's token is refused", async () => {
    const at = await propose();
    expect((await confirm("q1", at, "")).status).toBe(401);
    expect((await confirm("q1", at, term)).status).toBe(401);
    expect(h.store.questions.get("q1")?.status).toBe("pending");
    expect(h.store.threadMessages("task:t_c")).toEqual([]);
  });

  it("refuses with 409 when there is no proposal", async () => {
    ask("task:t_c");
    expect((await confirm("q1", "2020-01-01T00:00:00.000Z")).status).toBe(409);
    expect(h.store.questions.get("q1")?.status).toBe("pending");
  });

  it("refuses a bad body with 400 and an unknown question with 404", async () => {
    const at = await propose();
    expect(
      (await page("/api/questions/q1/confirm", { method: "POST", body: "{}" }))
        .status,
    ).toBe(400);
    expect((await confirm("nope", at)).status).toBe(404);
  });
});

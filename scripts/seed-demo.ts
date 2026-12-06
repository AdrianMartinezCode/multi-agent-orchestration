// Fills a database with a demo of every state the page shows (ADR 0060):
// threads, a subconversation tree, a subagent, metrics, a failure, a cancel,
// a pending question, a pending approval and tasks. Nothing is left queued, so a
// server started on it runs no turns.
// Usage: tsx scripts/seed-demo.ts <db> [--workspace <dir>]
// --workspace makes <dir> a git repo with one commit, for Claude agents'
// worktrees (`pnpm sandbox:live`, ADR 0061).
import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { commitTurn } from "../src/commit.ts";
import type { TurnMetrics } from "../src/metrics.ts";
import type { TurnStep } from "../src/steps.ts";
import { SqliteStore } from "../src/store.ts";
import type { AgentId, Envelope } from "../src/types.ts";
import { seedTasks } from "./seed-tasks.ts";

const [path, flag, workspace] = process.argv.slice(2);
if (!path || (flag !== undefined && (flag !== "--workspace" || !workspace))) {
  throw new Error("usage: seed-demo.ts <db> [--workspace <dir>]");
}
if (workspace) {
  mkdirSync(workspace, { recursive: true });
  writeFileSync(join(workspace, "hello.js"), 'console.log("hello");\n');
  const git = (...args: string[]) =>
    execFileSync(
      "git",
      ["-c", "user.name=demo", "-c", "user.email=demo@localhost", ...args],
      {
        cwd: workspace,
        stdio: "pipe",
      },
    );
  git("init", "-q");
  git("add", "hello.js");
  git("commit", "-q", "-m", "demo");
}
const store = new SqliteStore(path);

const claude = (ctx: number, cost: number, s: number): TurnMetrics => ({
  contextTokens: ctx,
  contextWindow: 1_000_000,
  inputTokens: Math.round(ctx / 10),
  cachedTokens: ctx,
  outputTokens: Math.round(ctx / 40),
  costUsd: cost,
  durationMs: s * 1000,
  peakRssBytes: 230_000_000,
  rssBytes: 210_000_000,
  cpuSeconds: s / 5,
});
const native = (tokens: number, s: number): TurnMetrics => ({
  inputTokens: tokens,
  cachedTokens: 0,
  outputTokens: Math.round(tokens / 8),
  durationMs: s * 1000,
});

function human(to: AgentId, body: string, thread: string): Envelope {
  return store.enqueue({
    thread,
    from: "human",
    to,
    kind: "tell",
    body,
    hops: 0,
  });
}

/** Claims `msg` and commits a turn for it, like a runner would. */
function turn(
  msg: Envelope,
  output: string,
  opts: {
    sends?: { to: AgentId; body: string }[];
    steps?: TurnStep[];
    metrics?: TurnMetrics;
    question?: { question: string; options: string[]; id: string };
  } = {},
): Envelope[] {
  const claimed = store.claimNext(msg.to);
  if (claimed?.id !== msg.id) throw new Error(`expected to claim ${msg.id}`);
  const sends = opts.sends ?? [];
  return commitTurn(store, {
    trigger: msg,
    agent: msg.to,
    output,
    toolCalls: [],
    outgoing: sends.map((s) => ({
      thread: msg.thread,
      from: msg.to,
      to: s.to,
      kind: "tell" as const,
      body: s.body,
      hops: msg.hops + 1,
    })),
    steps: [
      ...(opts.steps ?? []),
      ...sends.map(
        (s): TurnStep => ({
          kind: "tool_call",
          name: "send_message",
          args: { to: s.to, body: s.body },
          decision: { decision: "allow", rule: "can_message/2" },
        }),
      ),
    ],
    // Gate decisions, as the runners write them while the turn runs.
    audit: [
      ...(opts.steps ?? []).flatMap((s) =>
        s.kind === "tool_call" && !s.parent
          ? [
              {
                agent: msg.to,
                action: `tool:${s.name}`,
                args: s.args,
                decision: s.decision?.decision ?? ("allow" as const),
                rule: s.decision?.rule ?? "claude_tools/1",
                messageId: msg.id,
              },
            ]
          : [],
      ),
      ...sends.map((s) => ({
        agent: msg.to,
        action: "send_message",
        args: { to: s.to, body: s.body },
        decision: "allow" as const,
        rule: "can_message/2",
        messageId: msg.id,
      })),
      ...(opts.question
        ? [
            {
              agent: msg.to,
              action: "ask_human",
              args: {
                question: opts.question.question,
                options: opts.question.options,
              },
              decision: "allow" as const,
              rule: "ask_human_any/0",
              messageId: msg.id,
            },
          ]
        : []),
    ],
    ...(opts.metrics && { metrics: opts.metrics }),
    ...(opts.question && {
      questions: [
        {
          ...opts.question,
          agent: msg.to,
          thread: msg.thread,
          messageId: msg.id,
          multiple: false,
        },
      ],
    }),
  });
}

// 1. A planning thread: human → planner → researcher (with a subagent) and writer.
const t1 = "t-demo-plan";
const ask = human(
  "planner",
  "Plan a short blog post about **durable message queues** for agents. Ask research for two facts, then have writer draft it.",
  t1,
);
const [toResearch, toWriter] = turn(
  ask,
  "I'll split this: researcher finds two facts, writer drafts once they're in.",
  {
    sends: [
      {
        to: "researcher",
        body: "Find two facts about why durable queues help multi-agent systems. Cite sources.",
      },
      {
        to: "writer",
        body: "Draft a 150-word post on durable queues for agents. Facts will follow from researcher.",
      },
    ],
    metrics: native(3200, 4),
  },
);
if (!toResearch || !toWriter) throw new Error("planner sends");
const [researchReply] = turn(toResearch, "Two facts found.", {
  steps: [
    {
      kind: "model_call",
      round: 1,
      text: "I'll ask an Explore subagent to scan the docs.",
      calls: ["Agent"],
    },
    {
      kind: "tool_call",
      id: "toolu_sub1",
      name: "Agent",
      args: {
        subagent_type: "Explore",
        description: "Scan docs for queue facts",
        prompt: "Find where the docs explain why messages are durable.",
      },
      decision: { decision: "allow", rule: "claude_tools/1" },
      result:
        "Messages survive restarts (ADR 0003); a turn commits atomically (ADR 0014).",
    },
    {
      kind: "model_call",
      round: 1,
      parent: "toolu_sub1",
      text: "Searching docs/decisions for durability.",
      calls: ["Grep"],
    },
    {
      kind: "tool_call",
      parent: "toolu_sub1",
      name: "Grep",
      args: { pattern: "durable", path: "docs" },
      decision: { decision: "allow", rule: "claude_tools/1" },
    },
    { kind: "model_call", round: 2, text: "Sending both facts to planner." },
  ],
  sends: [
    {
      to: "planner",
      body: "1. A message survives a crash: it stays `queued` or `claimed` in SQLite and is retried.\n2. A turn's sends and its record commit in **one transaction**, so no half-done turn leaks.",
    },
  ],
  metrics: claude(48_200, 0.11, 21),
});
if (!researchReply) throw new Error("researcher reply");
turn(researchReply, "Forwarded the facts to writer.", {
  sends: [
    {
      to: "writer",
      body: "Facts:\n- messages survive crashes\n- turns commit atomically",
    },
  ],
  metrics: native(2100, 2),
});
const draftAsk = store
  .threadMessages(t1)
  .filter((m) => m.to === "writer" && m.status === "queued");
for (const m of draftAsk) {
  if (m.from === "planner" && m.body.startsWith("Facts")) {
    turn(m, "Draft sent.", {
      sends: [
        {
          to: "planner",
          body: "## Why agents need durable queues\n\nWhen agents talk through a queue that lives on disk, a crash loses nothing: every message waits, `queued`, until an agent finishes its turn. And because a turn commits all its messages at once, other agents never see half a thought.\n\n> Durable by default, atomic by design.",
        },
      ],
      metrics: native(4100, 6),
    });
  } else {
    turn(m, "Waiting for facts before drafting.", { metrics: native(900, 1) });
  }
}
const draft = store
  .threadMessages(t1)
  .find((m) => m.to === "planner" && m.status === "queued");
if (draft) {
  turn(draft, "Here is the post.", {
    sends: [],
    metrics: native(2600, 2),
    question: {
      id: "q-demo1",
      question: "The draft is ready. Where should I publish it?",
      options: ["Team blog", "README", "Keep as a draft"],
    },
  });
}

// 2. A coding thread: coder edits files, an approval waits, a failed turn earlier.
const t2 = "t-demo-code";
const fix = human("coder", "Fix the typo in `greet.js` and run the tests.", t2);
turn(fix, "Fixed `Helo` → `Hello` in greet.js. Tests pass (3/3).", {
  steps: [
    {
      kind: "model_call",
      round: 1,
      text: "Reading greet.js.",
      calls: ["Read"],
    },
    {
      kind: "tool_call",
      name: "Read",
      args: { file_path: "greet.js" },
      decision: { decision: "allow", rule: "claude_tools/1" },
    },
    {
      kind: "tool_call",
      name: "Edit",
      args: { file_path: "greet.js" },
      decision: { decision: "allow", rule: "claude_tools/1" },
    },
    {
      kind: "tool_call",
      name: "Bash",
      args: { command: "pnpm test" },
      decision: { decision: "allow", rule: "claude_tools/1" },
    },
    { kind: "model_call", round: 2, text: "Done." },
  ],
  metrics: claude(19_900, 0.04, 12),
});
const push = human("coder", "Now push it to a new branch.", t2);
// The gate asked: the push waits for the human, and the turn ends saying so.
store.approvals.request({
  agent: "coder",
  thread: t2,
  messageId: push.id,
  action: "tool:Bash",
  args: { command: "git push -u origin fix/greet-typo" },
  key: "tool:Bash git push",
  rule: "risky_in_tainted_thread/2",
});
turn(
  push,
  "Committed on `fix/greet-typo`. The push needs your approval; I'll push once it's approved.",
  {
    steps: [
      {
        kind: "tool_call",
        name: "Bash",
        args: {
          command:
            "git switch -c fix/greet-typo && git commit -am 'Fix greeting typo'",
        },
        decision: { decision: "allow", rule: "claude_tools/1" },
      },
      {
        kind: "tool_call",
        name: "Bash",
        args: { command: "git push -u origin fix/greet-typo" },
        decision: { decision: "ask", rule: "risky_in_tainted_thread/2" },
      },
    ],
    metrics: claude(22_400, 0.03, 9),
  },
);

// 3. A short thread stopped by the human, and one that failed.
const t3 = "t-demo-stop";
const oops = human(
  "researcher",
  "Summarise every ADR in one paragraph each.",
  t3,
);
store.cancelThread(t3, "cancelled by the human");
void oops;
const t4 = "t-demo-fail";
const bad = human("writer", "Write a haiku about message queues.", t4);
store.claimNext("writer");
store.release(bad.id, "OpenRouter 503: no healthy upstream");
store.fail(bad.id, "max attempts reached");

// 4. Tasks: a finished research run, one working, one asking (ADR 0070).
seedTasks(store);

store.close();
console.log(`seeded ${path}`);

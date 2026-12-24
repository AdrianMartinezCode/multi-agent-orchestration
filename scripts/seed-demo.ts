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
import { SqliteStore } from "../src/adapters/sqlite/sqlite-store.ts";
import { commitTurn } from "../src/core/app/commit.ts";
import type { TurnMetrics } from "../src/core/domain/metrics.ts";
import type { TurnStep } from "../src/core/domain/steps.ts";
import type { AgentId, Envelope } from "../src/core/domain/types.ts";
import { wireFeatures } from "../src/main/features.ts";
import { seedEvals } from "./seed-evals.ts";
import { seedGate } from "./seed-gate.ts";
import { seedLabelling } from "./seed-labelling.ts";
import { demoMemoryRoot, seedMemory } from "./seed-memory.ts";
import { seedPlans } from "./seed-plans.ts";
import { seedPlugins } from "./seed-plugins.ts";
import { seedTasks } from "./seed-tasks.ts";
import { seedVerificationLoop } from "./seed-verification-loop.ts";

wireFeatures();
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

/** A human post; with `team` it was sent to `team:<id>` and `to` is its lead (ADR 0096). */
function human(
  to: AgentId,
  body: string,
  thread: string,
  team?: string,
): Envelope {
  return store.enqueue({
    thread,
    from: "human",
    to,
    kind: "tell",
    body,
    hops: 0,
    ...(team && { team }),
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
                rule: s.decision?.rule ?? "read_only_tool/1",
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

// 1. A planning thread: human → lead → researcher (with a subagent) and architect.
const t1 = "t-demo-plan";
const ask = human(
  "lead",
  "Plan **rate limiting** for the login endpoint. Ask research for the usual limits, then have architect write the spec.",
  t1,
);
const [toResearch, toArchitect] = turn(
  ask,
  "I'll split this: researcher checks the usual limits, architect writes the spec once they're in.",
  {
    sends: [
      {
        to: "researcher",
        body: "Find the usual limits for failed logins (per account, per IP) and how they reset. Cite sources.",
      },
      {
        to: "architect",
        body: "Write a spec for rate limiting `POST /login`. Facts will follow from researcher.",
      },
    ],
    metrics: claude(12_400, 0.02, 4),
  },
);
if (!toResearch || !toArchitect) throw new Error("lead sends");
const [researchReply] = turn(toResearch, "Two facts found.", {
  steps: [
    {
      kind: "model_call",
      round: 1,
      text: "I'll ask a research-worker subagent to check the guidance.",
      calls: ["Agent"],
    },
    {
      kind: "tool_call",
      id: "toolu_sub1",
      name: "Agent",
      args: {
        subagent_type: "research-worker",
        description: "Find login rate limit guidance",
        prompt: "Find primary guidance on limiting failed logins.",
      },
      decision: { decision: "allow", rule: "subagent_allowed/1" },
      result:
        "OWASP: limit failed attempts per account, not only per IP; lock out or slow down after a few failures.",
    },
    {
      kind: "model_call",
      round: 1,
      parent: "toolu_sub1",
      text: "Searching for the OWASP authentication cheat sheet.",
      calls: ["WebSearch"],
    },
    {
      kind: "tool_call",
      parent: "toolu_sub1",
      name: "WebSearch",
      args: { query: "OWASP authentication cheat sheet failed login" },
      decision: { decision: "allow", rule: "web_allowed/1" },
    },
    { kind: "model_call", round: 2, text: "Sending both facts to lead." },
  ],
  sends: [
    {
      to: "lead",
      body: "1. Limit failed logins **per account**, not only per IP, so a botnet cannot spread attempts.\n2. A common default is **5 failures in 15 minutes**, then a growing delay rather than a hard lockout.",
    },
  ],
  metrics: claude(48_200, 0.11, 21),
});
if (!researchReply) throw new Error("researcher reply");
turn(researchReply, "Forwarded the facts to architect.", {
  sends: [
    {
      to: "architect",
      body: "Facts:\n- limit per account and per IP\n- 5 failures in 15 minutes, then a growing delay",
    },
  ],
  metrics: claude(14_100, 0.02, 3),
});
const specAsk = store
  .threadMessages(t1)
  .filter((m) => m.to === "architect" && m.status === "queued");
for (const m of specAsk) {
  if (m.from === "lead" && m.body.startsWith("Facts")) {
    turn(m, "Spec sent.", {
      sends: [
        {
          to: "lead",
          body: "## Spec: login rate limit\n\n**Goal**: after 5 failed logins in 15 minutes for an account or an IP, `POST /login` answers 429 with `Retry-After`.\n\n**Tests**\n- given 5 failures, when a 6th login comes, then 429\n- given a success, then the account's counter resets\n\n> Per account and per IP, delay before lockout.",
        },
      ],
      metrics: claude(31_000, 0.09, 14),
    });
  } else {
    turn(m, "Waiting for facts before writing the spec.", {
      metrics: claude(9_000, 0.01, 2),
    });
  }
}
const spec = store
  .threadMessages(t1)
  .find((m) => m.to === "lead" && m.status === "queued");
if (spec) {
  turn(spec, "Here is the spec.", {
    sends: [],
    metrics: claude(16_800, 0.02, 3),
    question: {
      id: "q-demo1",
      question: "The spec is ready. Build it now?",
      options: ["Build", "Revise the spec", "Keep as a draft"],
    },
  });
}

// 2. A coding thread: builder edits files, an approval waits, a failed turn earlier.
const t2 = "t-demo-code";
const fix = human(
  "builder",
  "Fix the typo in `greet.js` and run the tests.",
  t2,
);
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
      decision: { decision: "allow", rule: "read_only_tool/1" },
    },
    {
      kind: "tool_call",
      name: "Edit",
      args: { file_path: "greet.js" },
      decision: { decision: "allow", rule: "edit_in_workspace/2" },
    },
    {
      kind: "tool_call",
      name: "Bash",
      args: { command: "pnpm test" },
      decision: { decision: "allow", rule: "bash_allowed/2" },
    },
    { kind: "model_call", round: 2, text: "Done." },
  ],
  metrics: claude(19_900, 0.04, 12),
});
const push = human("builder", "Now push it to a new branch.", t2);
// The gate asked: the push waits for the human, and the turn ends saying so.
store.approvals.request({
  agent: "builder",
  thread: t2,
  messageId: push.id,
  action: "tool:Bash",
  args: { command: "git push -u origin fix/greet-typo" },
  key: "tool:Bash git push",
  rule: "tainted_thread/1",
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
        decision: { decision: "allow", rule: "bash_allowed/2" },
      },
      {
        kind: "tool_call",
        name: "Bash",
        args: { command: "git push -u origin fix/greet-typo" },
        decision: { decision: "ask", rule: "tainted_thread/1" },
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
const bad = human("architect", "Write a spec for a dark mode toggle.", t4);
store.claimNext("architect");
store.release(bad.id, "claude exited with code 1: API overloaded (529)");
store.fail(bad.id, "max attempts reached");

// 4. A thread sent to team:dev, answered by its lead (ADR 0096).
const t5 = "t-demo-team";
const toTeam = human("lead", "Add a team filter to the task list.", t5, "dev");
turn(
  toTeam,
  "On it: architect specs a `team` filter on `GET /api/tasks` and the Tasks view, then builder implements it.",
  { metrics: claude(11_200, 0.02, 4) },
);

// 4b. A thread with an agent from a plugin (ADR 0154).
const toMixer = human(
  "audio.mixer",
  "Ramp the master gain over 20 ms when a clip starts.",
  "t-demo-plugin",
);
turn(
  toMixer,
  "Added a 20 ms linear ramp in `gain.ts`; the clip edges no longer click.",
  {
    // Gate decisions of a plugin's agent, for the Gate page's chip (ADR 0158).
    steps: [
      {
        kind: "tool_call",
        name: "Edit",
        args: { file_path: "gain.ts" },
        decision: { decision: "allow", rule: "edit_in_workspace/2" },
      },
    ],
    metrics: claude(9_800, 0.02, 4),
  },
);

// 5. Tasks: a finished research run, one working, one asking, one for a team (ADR 0070, 0096).
seedTasks(store);
// 5a. Evals: six weeks of scored tasks, small and empty samples, two suite runs (docs/design/evals).
seedEvals(store, path);
// 5a2. Automatic labelling: an item in every state (docs/design/evals-labelling).
seedLabelling(store);
// 5b. Plugins: the sandbox's registry and a task for a plugin's agent (ADR 0154).
seedPlugins(store, path);
// 6. Verification-loop runs of verify-change (ADR 0119).
seedVerificationLoop(store);
// 7. Adaptive workflow runs with their plans (ADR 0120).
seedPlans(store);
// 8. Agent memory next to the database, never in data/memory (ADR 0125).
seedMemory(demoMemoryRoot(path));
// 9. Gate decisions with recorded proof trees, for the Gate page (ADR 0153).
await seedGate(store);

store.close();
console.log(`seeded ${path}`);

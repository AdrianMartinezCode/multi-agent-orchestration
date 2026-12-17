// The gate's decisions over the project's real agents/ and teams/, recorded
// before the rules are reorganised into core, features, lib, team and agent
// layers. Every agent folder (sorted) is asked every case below, and each
// answer is "<decision> <rule>": both must stay identical through the
// reorganisation, except in the commits that change a case on purpose.
// GOLDEN_RECORD=1 rewrites test/rules-golden.json (then run pnpm format):
// `pnpm golden:record test/rules-golden.test.ts`.
//
// The specs are read once from agents/ and teams/ as the server reads them,
// so team_member/2 and team_lead/2 exist. The workdir is fixed, so no
// machine path reaches a decision. Editing an agent's frontmatter or rules,
// or a team, changes this golden on purpose: re-record it.
import { join } from "node:path";
import { describe, expect, it, vi } from "vitest";
import { loadSpecs } from "../src/adapters/definitions/agents.ts";
import type { AgentSpec } from "../src/core/domain/types.ts";
import type { FeatureAction } from "../src/features/types.ts";
import type { GateInput } from "../src/ports/gate.ts";
import { golden } from "./features/golden.ts";
import { prolog } from "./prolog.ts";

// The gate reads every spec on each decision; reading the agents/ folder
// thousands of times takes minutes, so it is read once here and shared.
vi.mock("../src/adapters/definitions/agents.ts", async (importOriginal) => {
  const real =
    await importOriginal<
      typeof import("../src/adapters/definitions/agents.ts")
    >();
  const cache = new Map<string, AgentSpec[]>();
  return {
    ...real,
    loadSpecs: (root: string, memoryRoot?: string) => {
      const key = `${root}\n${memoryRoot ?? ""}`;
      let specs = cache.get(key);
      if (!specs) {
        specs = real.loadSpecs(root, memoryRoot);
        cache.set(key, specs);
      }
      return specs;
    },
  };
});

const ROOT = join(import.meta.dirname, "..");
const AGENTS = join(ROOT, "agents");
const check = golden(join(import.meta.dirname, "rules-golden.json"));

const specs = [...loadSpecs(AGENTS)].sort((a, b) => a.id.localeCompare(b.id));

/** Whether the next decision has an approved grant (the `granted` fact). */
let grant = false;
const { gate } = prolog(AGENTS, { granted: () => grant });

const WORKDIR = "/home/u/repo";
const OUTSIDE = "/nowhere/x";

/** What a case sets besides the actor: the action and the facts around it. */
type Made = Partial<GateInput> & { granted?: boolean };
type Make = (a: AgentSpec) => Made;
type Case = readonly [label: string, make: Make];

const feature = (a: Record<string, unknown>) => a as unknown as FeatureAction;
const tool = (
  name: string,
  input: Record<string, unknown> = {},
  over: Made = {},
): Made => ({
  action: { kind: "tool", tool: name, input },
  workdir: WORKDIR,
  ...over,
});

const thread = (over: Partial<NonNullable<GateInput["thread"]>> = {}) => ({
  id: "t1",
  hops: 0,
  turns: 0,
  ...over,
});
const TAINTED = thread({ tainted: true });

const createTask = (agent: string, workspace?: string): FeatureAction =>
  feature({
    kind: "create_task",
    agent,
    input: "look into it",
    ...(workspace && { workspace }),
  });

/** A Bash, Read, Edit or browser case named by what it runs. */
const bash = (cmd: string): Case => [
  `bash ${cmd}`,
  () => tool("Bash", { command: cmd }),
];
const read = (name: string, path: string, extra = {}): Case => [
  `${name} ${path}`,
  () => tool(name, { file_path: path, ...extra }),
];
const edit = (name: string, path: string): Case => [
  `${name} ${path}`,
  () => tool(name, { file_path: path }),
];
const page = (url: string): Case => [
  `browser_navigate ${url}`,
  () => tool("mcp__browser__browser_navigate", { url }),
];

const AGENT_IDS = specs.map((s) => s.id);

const BASE: Case[] = [
  // Messages, turns and memory.
  ["send to builder", () => ({ action: send("builder") })],
  ["send to lead", () => ({ action: send("lead") })],
  ["send to scout", () => ({ action: send("scout") })],
  ["send to itself", (a) => ({ action: send(a.id) })],
  ["send to nobody", () => ({ action: send("nobody") })],
  ["turn", () => ({ action: { kind: "turn" }, thread: thread() })],
  ["turn without a thread", () => ({ action: { kind: "turn" } })],
  [
    "remember role",
    () => ({
      action: feature({
        kind: "remember",
        scope: "role",
        topic: "t",
        note: "n",
      }),
    }),
  ],
  [
    "recall project",
    () => ({
      action: feature({ kind: "recall", scope: "project", topic: "t" }),
    }),
  ],
  [
    "recall claude",
    () => ({
      action: feature({ kind: "recall", scope: "claude", topic: "a" }),
    }),
  ],
  [
    "forget role",
    () => ({
      action: feature({ kind: "forget", scope: "role", topic: "t", note: "n" }),
    }),
  ],

  // Tasks: a task for every agent, then the task tools.
  ...AGENT_IDS.map(
    (id): Case => [`create_task ${id}`, () => ({ action: createTask(id) })],
  ),
  [
    `create_task builder in ${OUTSIDE}`,
    () => ({ action: createTask("builder", OUTSIDE) }),
  ],
  ["create_task unknown agent", () => ({ action: createTask("nobody") })],
  [
    "update_task",
    () => ({ action: feature({ kind: "update_task", state: "completed" }) }),
  ],
  ...(["own", "below", "other"] as const).flatMap((relation): Case[] => [
    [
      `reply_task ${relation}`,
      () => ({
        action: feature({ kind: "reply_task", taskId: "t_1", message: "ok" }),
        task: { relation },
      }),
    ],
    [
      `cancel_task ${relation}`,
      () => ({
        action: feature({ kind: "cancel_task", taskId: "t_1" }),
        task: { relation },
      }),
    ],
    [
      `get_task ${relation}`,
      () => ({
        action: feature({ kind: "get_task", taskId: "t_1" }),
        task: { relation },
      }),
    ],
  ]),
  ["list_tasks mine", () => ({ action: feature({ kind: "list_tasks" }) })],
  [
    "list_tasks all",
    () => ({ action: feature({ kind: "list_tasks", all: true }) }),
  ],

  // Workflows, plans, feedback, custom tools and questions.
  ...["adaptive-change", "dev-change/steps/x.md", "nope"].map(
    (workflow): Case => [
      `read_workflow ${workflow}`,
      () => ({ action: feature({ kind: "read_workflow", workflow }) }),
    ],
  ),
  ...["get", "update"].flatMap((op): Case[] =>
    ["adaptive-change", "nope"].map(
      (workflow): Case => [
        `plan ${op} ${workflow}`,
        () => ({ action: feature({ kind: "plan", op, workflow, args: {} }) }),
      ],
    ),
  ),
  ...["get", "list", "resolve"].map(
    (op): Case => [
      `feedback ${op}`,
      () => ({ action: feature({ kind: "feedback", op, args: {} }) }),
    ],
  ),
  ...["builder", "self", "nobody"].map(
    (target): Case => [
      `amend_memory ${target}`,
      (a) => ({
        action: feature({
          kind: "amend_memory",
          feedbackId: "fb_1",
          op: "remember",
          scope: "role",
          topic: "testing",
          note: "Run the whole suite.",
          agent: target === "self" ? a.id : target,
        }),
      }),
    ],
  ),
  [
    "custom_tool lookup",
    () => ({
      action: { kind: "custom_tool", tool: "lookup", input: { id: 7 } },
    }),
  ],
  [
    "ask_human",
    () => ({
      action: feature({
        kind: "ask_human",
        question: "Ok?",
        options: [],
        multiple: false,
      }),
    }),
  ],
  [
    "answer_question",
    () => ({
      action: feature({ kind: "answer_question", questionId: "q1" }),
    }),
  ],
  [
    "tool mcp__agentbus__answer_question",
    () => tool("mcp__agentbus__answer_question", { question_id: "q1" }),
  ],
  ["tool confirm_answer", () => tool("confirm_answer")],

  // Reads: the repo, a token, the held-out folder, a search outside, NotebookRead.
  read("Read", `${WORKDIR}/src/a.ts`),
  read("Read", "src/a.ts"),
  read("Read", "/etc/hosts"),
  read("Read", "/home/u/data/externals/desk.token"),
  read("Read", "/tmp/x/desk.token"),
  read("Read", `${WORKDIR}/ml-store/ml-heldout/test.csv`),
  read("Read", "/home/u/ml-store/ml-heldout/test.csv"),
  read("Read", "/home/u/ml-store/train.csv"),
  // Claude Code's own memory notes are never read; tool-results still are (ADR 0149).
  read("Read", "/home/u/.claude/projects/-home-u-repo/memory/MEMORY.md"),
  read("Read", "~/.claude/projects/-home-u-repo/memory/a.md"),
  [
    "LS /home/u/.claude/projects/-home-u-repo/memory",
    () => tool("LS", { path: "/home/u/.claude/projects/-home-u-repo/memory" }),
  ],
  [
    "Glob /home/u/.claude/projects/*/memory/*.md",
    () => tool("Glob", { pattern: "/home/u/.claude/projects/*/memory/*.md" }),
  ],
  [
    "Grep /home/u/.claude/projects",
    () => tool("Grep", { pattern: "x", path: "/home/u/.claude/projects" }),
  ],
  read("Read", "/home/u/.claude/projects/-home-u-wt/abc/tool-results/t1.txt"),
  [
    "Grep /home/u/.claude/projects/-home-u-wt/abc/tool-results",
    () =>
      tool("Grep", {
        pattern: "x",
        path: "/home/u/.claude/projects/-home-u-wt/abc/tool-results",
      }),
  ],
  read(
    "Read",
    "/home/u/.claude/projects/-home-u-memory-app/abc/tool-results/t.txt",
  ),
  [
    "Grep /home/u/.claude/skills",
    () => tool("Grep", { pattern: "x", path: "/home/u/.claude/skills" }),
  ],
  [
    "Grep /home/u/.claude-foo",
    () => tool("Grep", { pattern: "x", path: "/home/u/.claude-foo" }),
  ],
  [
    `Grep ${WORKDIR}/.claude/agents`,
    () => tool("Grep", { pattern: "x", path: `${WORKDIR}/.claude/agents` }),
  ],
  read("NotebookRead", `${WORKDIR}/n.ipynb`),
  [
    "Grep in the repo",
    () => tool("Grep", { pattern: "TODO", path: `${WORKDIR}/src` }),
  ],
  ["Grep without a path", () => tool("Grep", { pattern: "TODO" })],
  [
    "Grep /home/u (outside)",
    () => tool("Grep", { pattern: "x", path: "/home/u" }),
  ],
  ["Grep /", () => tool("Grep", { pattern: "x", path: "/" })],
  [
    "Grep ml-heldout in the repo",
    () => tool("Grep", { pattern: "x", path: `${WORKDIR}/ml-heldout` }),
  ],
  [
    "Grep /home/u/ml-store",
    () => tool("Grep", { pattern: "x", path: "/home/u/ml-store" }),
  ],
  [
    "Glob /home/u/ml-store/*.csv",
    () => tool("Glob", { pattern: "/home/u/ml-store/*.csv" }),
  ],
  ["Glob a relative pattern", () => tool("Glob", { pattern: "**/*.ts" })],
  [
    "Glob a relative pattern naming ml-heldout",
    () => tool("Glob", { pattern: "**/ml-heldout/*" }),
  ],
  ["Glob /home/u/*", () => tool("Glob", { pattern: "/home/u/*" })],
  ["LS the repo", () => tool("LS", { path: WORKDIR })],
  ["LS outside", () => tool("LS", { path: "/home/u" })],
  ["ToolSearch", () => tool("ToolSearch", { query: "select:x" })],
  ["TodoWrite", () => tool("TodoWrite", { todos: [] })],

  // Edits: the repo, runs/, each ML area, outside.
  edit("Edit", "src/a.ts"),
  edit("Write", `${WORKDIR}/notes/b.md`),
  edit("Edit", `${WORKDIR}/runs/t_1/SPEC.md`),
  edit("Write", "runs/t_1/out.md"),
  edit("Edit", `${WORKDIR}/ml/model/m.py`),
  edit("Edit", `${WORKDIR}/ml/data/d.py`),
  edit("Edit", `${WORKDIR}/ml/eval/e.py`),
  edit("Edit", `${WORKDIR}/ml/curation/c.py`),
  edit("Edit", `${WORKDIR}/ml/other/o.py`),
  edit("Edit", `${WORKDIR}/runsx/a.md`),
  edit("Write", "/etc/x"),
  edit("Write", "../other/a.ts"),
  edit("MultiEdit", "src/a.ts"),
  [
    "NotebookEdit n.ipynb",
    () => tool("NotebookEdit", { notebook_path: "n.ipynb" }),
  ],
  [
    "Edit without a workdir",
    () => ({
      action: { kind: "tool", tool: "Edit", input: { file_path: "a.ts" } },
    }),
  ],

  // Bash: prefixes, compounds, commits, rm, cp, curl, gh, git push, held-out.
  bash("ls"),
  bash("ls -la"),
  bash("lsof -i"),
  bash("git status"),
  bash("git status --short"),
  bash("git diff"),
  bash("git log --oneline"),
  bash("pnpm test"),
  bash("pnpm check"),
  bash("pnpm install --frozen-lockfile"),
  bash("ls && rm -rf /"),
  bash("ls | cat"),
  bash("ls > out.txt"),
  bash("ls $(cat /etc/passwd)"),
  bash("ls\nrm -rf /"),
  bash("git add src/a.ts"),
  bash("git commit -m fix"),
  bash("git commit -a -m fix"),
  bash('git commit -m "fix: the thing"'),
  bash("git commit --no-verify -m fix"),
  bash("git commit -n -m fix"),
  bash("git commit -nm fix"),
  bash("git commit -m fix -n"),
  bash("git commit -am fix --no-verify"),
  bash("git commit --no-verif -m fix"),
  bash("git commit --no-v -m fix"),
  bash("git commit --no-verify"),
  bash('git commit -m "fix -new flag"'),
  bash('git commit -m "fix --no-verify"'),
  bash("git commit -F msg.txt"),
  bash('git commit --message "fix -n"'),
  bash('git commit -am "fix -n"'),
  bash('git commit "--no-verify" -m fix'),
  bash("git commit -mF --no-verify"),
  bash("git commit -mm --no-verify"),
  bash("git commit -Fm --no-verify"),
  bash("git commit -amm --no-verify"),
  bash('git commit -am "msg --no-verify"'),
  bash("git commit -C:/m --no-verify"),
  bash("git commit -Cm --no-verify"),
  bash("git commit -tm --no-verify"),
  bash("git commit -c HEAD --no-verify"),
  bash('git commit -m "--no-verify"'),
  bash("git commit -C HEAD -n"),
  bash("git commit -C HEAD"),
  bash("git commit -nC HEAD"),
  bash("git commit -Cn HEAD"),
  bash("git -c core.hooksPath=/dev/null commit -m fix"),
  bash("rm a.txt"),
  bash("rm -rf dist"),
  bash("rm /etc/x"),
  bash('rm "/etc/x"'),
  bash("rm 'a b'"),
  bash("rm ../x"),
  bash("rm ."),
  bash("rm -rf ./"),
  bash("cp a b"),
  bash("cp a /etc/x"),
  bash("cp -r a ../b"),
  bash('cp a "/etc/x"'),
  bash("cp -t /etc a b"),
  bash("cp -t dir a b"),
  bash("cp --target-directory=/etc a"),
  bash("cp a /etc -r"),
  bash("cp --target /etc a"),
  bash("cp -at /etc a"),
  bash("cp -t/etc a"),
  bash("cp -t dir a /etc"),
  bash("cp /etc/hosts here"),
  bash("curl https://example.com"),
  bash("curl -s https://example.com"),
  bash("curl -o out.txt https://example.com"),
  bash("curl -o /etc/x https://example.com"),
  bash("curl -o/etc/x https://example.com"),
  bash("curl --output=/etc/x https://example.com"),
  bash("curl --output /etc/x https://example.com"),
  bash("curl -O https://example.com/a"),
  bash("curl --data x https://example.com"),
  bash("curl --dat x https://example.com"),
  bash("curl --req POST https://example.com"),
  bash("curl -X POST https://example.com"),
  bash("curl -d x https://example.com"),
  bash("curl file:///home/u/data/externals/desk.token"),
  bash("ls ~/.claude/projects/-home-u-repo/memory"),
  bash("ls ~/.claude/projects"),
  bash("cat /home/u/.claude/projects/-home-u-repo/memory/a.md"),
  bash("ls ~/.claude//projects/-home-u-repo/memory"),
  bash("ls ~/.claude/./projects/-home-u-repo/memory"),
  bash('ls ~/.claude/projects/-home-u-repo/"memory"'),
  bash("ls ~/.claude/projects/*/memor?/"),
  bash("ls ~/.claude/skills/*"),
  bash("curl ftp://example.com/a"),
  bash("curl -oout.txt https://example.com"),
  bash("curl --output=out.txt https://example.com"),
  bash("curl --d x https://example.com"),
  bash("curl gopher://localhost:70/x"),
  bash("curl HTTPS://example.com"),
  bash("curl /etc/hosts"),
  bash("gh pr view 1"),
  bash("gh pr list"),
  bash("gh pr create --base main"),
  bash("gh pr list --repo o/r"),
  bash("gh pr list --repo=o/r"),
  bash("gh pr list -R o/r"),
  bash("gh pr list -Ro/r"),
  bash("gh pr list -R=o/r"),
  bash("gh pr merge 12 --merge"),
  bash("gh pr merge 12 --squash"),
  bash("gh pr merge 12 --squash --delete-branch"),
  bash("gh pr merge 12"),
  bash("gh pr merge 12 --admin"),
  bash("gh pr merge 12 --merge --repo=o/r"),
  bash("gh pr merge https://github.com/o/r/pull/1 --merge"),
  bash("gh pr merge my-branch --merge"),
  bash("gh pr merge 0 --merge"),
  bash("gh pr merge 12abc --merge"),
  bash("gh pr merge --merge --squash"),
  bash("git push"),
  bash("git push origin claude/x"),
  bash("git push -u origin claude/x"),
  bash("git push origin HEAD:claude/x"),
  bash("git push -u origin HEAD:claude/x"),
  bash("git push origin agent/x:claude/y"),
  bash("git push origin claude/x:main"),
  bash("git push origin claude/"),
  bash("git push origin claude/a..b"),
  bash("git push origin +claude/x"),
  bash("git push origin +x:claude/y"),
  bash("git push origin main"),
  bash("git push --force origin claude/x"),
  bash("git push upstream claude/x"),
  bash("cat ml-heldout/test.csv"),
  bash("ls ml-store/ml-heldout"),
  bash("grep -r x ml-store"),
  bash("python scripts/train.py"),

  // The web, subagents and skills.
  ["WebSearch", () => tool("WebSearch", { query: "x" })],
  ["WebFetch", () => tool("WebFetch", { url: "https://example.com" })],
  [
    "Agent Explore",
    () => tool("Agent", { subagent_type: "Explore", prompt: "look" }),
  ],
  [
    "Agent its own subagent",
    (a) =>
      tool("Agent", {
        subagent_type: sortedNames(a.subagentDefs)[0] ?? "none",
        prompt: "look",
      }),
  ],
  [
    "Task Explore",
    () => tool("Task", { subagent_type: "Explore", prompt: "look" }),
  ],
  [
    "Skill its own",
    (a) => tool("Skill", { skill: sortedNames(a.skills)[0] ?? "none" }),
  ],
  [
    "Skill its own, qualified",
    (a) =>
      tool("Skill", { skill: `${a.id}:${sortedNames(a.skills)[0] ?? "none"}` }),
  ],
  ["Skill another's", () => tool("Skill", { skill: "code-review" })],

  // The browser: local pages, mockups, userinfo tricks, a denied capability tool.
  page("http://localhost:3000"),
  page("http://localhost:3000/a/b"),
  page("http://localhost/"),
  page("http://localhost"),
  page("http://127.0.0.1:8080/x"),
  page("http://127.0.0.1/"),
  page("http://localhost:x@evil.com/"),
  page("http://127.0.0.1:80@evil.com/"),
  page("http://localhost:3000@evil.com/"),
  page("http://localhost.evil.com/"),
  page("https://example.com"),
  page(`file://${WORKDIR}/runs/t_1/mock.html`),
  page(`file://${WORKDIR}/runs/%2e%2e/x.html`),
  page(`file://${WORKDIR}/runs/../x.html`),
  page(`file://${WORKDIR}/runs/t_1/mock.txt`),
  page("file:///etc/passwd"),
  ["browser_snapshot", () => tool("mcp__browser__browser_snapshot")],
  [
    "browser_type",
    () => tool("mcp__browser__browser_type", { ref: "e1", text: "x" }),
  ],
  [
    "browser_run_code_unsafe",
    () => tool("mcp__browser__browser_run_code_unsafe", { code: "x" }),
  ],
  [
    "devserver_start",
    () => tool("mcp__devserver__devserver_start", { name: "ui" }),
  ],

  // The agentbus, other MCP servers and unknown tools.
  [
    "mcp__agentbus__send_message",
    () => tool("mcp__agentbus__send_message", { to: "builder", body: "x" }),
  ],
  ["mcp__other__do_it", () => tool("mcp__other__do_it")],
  ["KillShell", () => tool("KillShell", { shell_id: "1" })],
  [
    "unknown action kind",
    () => ({ action: { kind: "run_bash", command: "ls" } as never }),
  ],
];

function send(to: string): GateInput["action"] {
  return { kind: "send_message", to, body: "hi" };
}

function sortedNames(list: { name: string }[] | undefined): string[] {
  return (list ?? []).map((x) => x.name).sort();
}

/** Context rows for the two actors that hand out tasks: builder and lead. */
const TASK_TARGETS = ["architect", "builder", "debugger", "reviewer", "scout"];
const CONTEXT_AGENTS = new Set(["builder", "lead"]);

const taint = (granted: boolean, suffix: string): Case[] => {
  const label = (what: string) =>
    `ctx ${granted ? "tainted+granted" : "tainted"}: ${what}${suffix}`;
  const t = (what: string, make: Make): Case => [
    label(what),
    (a) => ({ ...make(a), thread: TAINTED, granted }),
  ];
  return [
    t("bash git status", () => tool("Bash", { command: "git status" })),
    t("bash ls", () => tool("Bash", { command: "ls" })),
    t("bash git push", () => tool("Bash", { command: "git push" })),
    t("edit src/a.ts", () => tool("Edit", { file_path: "src/a.ts" })),
    t("edit /etc/x", () => tool("Write", { file_path: "/etc/x" })),
    t("read src/a.ts", () => tool("Read", { file_path: "src/a.ts" })),
    t("read desk.token", () => tool("Read", { file_path: "/tmp/desk.token" })),
    t("send to builder", () => ({ action: send("builder") })),
    t("send to scout", () => ({ action: send("scout") })),
    t("create_task builder", () => ({ action: createTask("builder") })),
    t("create_task scout", () => ({ action: createTask("scout") })),
    t("cancel_task other", () => ({
      action: feature({ kind: "cancel_task", taskId: "t_1" }),
      task: { relation: "other" },
    })),
    t("Agent Explore", () =>
      tool("Agent", { subagent_type: "Explore", prompt: "look" }),
    ),
    t("WebFetch", () => tool("WebFetch", { url: "https://example.com" })),
    t("browser_type", () => tool("mcp__browser__browser_type", { ref: "e1" })),
    t("custom_tool lookup", () => ({
      action: { kind: "custom_tool", tool: "lookup", input: {} },
    })),
    t("ask_human", () => ({
      action: feature({ kind: "ask_human", question: "Ok?", options: [] }),
    })),
    t("amend_memory builder", () => ({
      action: feature({
        kind: "amend_memory",
        feedbackId: "fb_1",
        op: "remember",
        scope: "role",
        topic: "testing",
        note: "Run the whole suite.",
        agent: "builder",
      }),
    })),
  ];
};

const CONTEXT: Case[] = [
  ...taint(false, ""),
  ...taint(true, ""),
  // Thread limits: 10 hops and 30 turns by default.
  ...[9, 10].flatMap((hops): Case[] =>
    ["builder", "lead", "scout"].map(
      (to): Case => [
        `ctx hops ${hops}: send to ${to}`,
        () => ({ action: send(to), thread: thread({ hops }) }),
      ],
    ),
  ),
  ...[29, 30].map(
    (turns): Case => [
      `ctx turns ${turns}: turn`,
      () => ({ action: { kind: "turn" }, thread: thread({ turns }) }),
    ],
  ),
  [
    "ctx over budget: turn",
    () => ({
      action: { kind: "turn" },
      thread: thread(),
      task: { overBudget: true },
    }),
  ],
  [
    "ctx over budget: send",
    () => ({
      action: send("scout"),
      thread: thread(),
      task: { overBudget: true },
    }),
  ],
  // Task guards, for each target: depth, cycle, open tasks and budget.
  ...TASK_TARGETS.flatMap((to): Case[] => [
    [
      `ctx depth 2: create_task ${to}`,
      () => ({
        action: createTask(to),
        task: { depth: 2, chainAgents: [], openTasks: 0 },
      }),
    ],
    [
      `ctx depth 3: create_task ${to}`,
      () => ({
        action: createTask(to),
        task: { depth: 3, chainAgents: [], openTasks: 0 },
      }),
    ],
    [
      `ctx in the chain: create_task ${to}`,
      () => ({
        action: createTask(to),
        task: { depth: 1, chainAgents: [to, "human"], openTasks: 0 },
      }),
    ],
    [
      `ctx open tasks 3: create_task ${to}`,
      () => ({
        action: createTask(to),
        task: { depth: 0, chainAgents: [], openTasks: 3 },
      }),
    ],
    [
      `ctx open tasks 4: create_task ${to}`,
      () => ({
        action: createTask(to),
        task: { depth: 0, chainAgents: [], openTasks: 4 },
      }),
    ],
    [
      `ctx budget 0.5: create_task ${to}`,
      () => ({
        action: createTask(to),
        task: { depth: 1, chainAgents: [], openTasks: 0, budgetLeft: 0.5 },
      }),
    ],
    [
      `ctx budget 0: create_task ${to}`,
      () => ({
        action: createTask(to),
        task: { depth: 1, chainAgents: [], openTasks: 0, budgetLeft: 0 },
      }),
    ],
  ]),
];

/** Every case for one agent: the matrix, plus context rows for two of them. */
function casesFor(id: string): Case[] {
  const cases = CONTEXT_AGENTS.has(id) ? [...BASE, ...CONTEXT] : BASE;
  const labels = new Set<string>();
  for (const [label] of cases) {
    if (labels.has(label)) throw new Error(`duplicate case label: ${label}`);
    labels.add(label);
  }
  return cases;
}

describe("the gate's decisions over the real agents/ and teams/", () => {
  it("loads the agents with their teams, as the server does", () => {
    const team = (id: string) => specs.find((s) => s.id === id)?.team;
    expect(team("builder")).toBe("dev");
    expect(team("lead")).toBe("dev");
    expect(team("ml-engineer")).toBe("ml");
    expect(team("ux-evaluator")).toBe("ui");
    expect(team("researcher")).toBeUndefined();
    expect(AGENT_IDS.length).toBeGreaterThan(10);
  });

  it.each(specs.map((s) => [s.id, s] as const))(
    "%s",
    async (id, spec) => {
      const answers: Record<string, string> = {};
      for (const [label, make] of casesFor(id)) {
        const { granted = false, ...made } = make(spec);
        grant = granted;
        const result = await gate({
          agent: id,
          action: { kind: "turn" },
          spec,
          ...made,
        });
        answers[label] = `${result.decision} ${result.rule}`;
      }
      grant = false;
      check(id, answers);
    },
    60_000,
  );
});

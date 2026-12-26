// Gate contract cases. Any gate implementation (rules/gate.pl since
// iteration 4) must pass all of them unchanged (ADR 0006).
import type { FeedbackSpec } from "../src/features/feedback/app/field.ts";
import type { FeedbackAction } from "../src/features/feedback/app/tools.ts";
import type { MemoryAction } from "../src/features/memory/app/act.ts";
import type { AskHuman } from "../src/features/questions/app/tools.ts";
import type { FeatureAction } from "../src/features/types.ts";

/** A memory action as the registry's tools make it (ADR 0132). */
export const mem = (a: MemoryAction) => a as unknown as FeatureAction;
/** A recall in the read-only claude scope (ADR 0151). */
const claudeRecall = () =>
  ({ kind: "recall", scope: "claude", topic: "a" }) as unknown as FeatureAction;
/** An `ask_human` action as the questions feature makes it (ADR 0133). */
const question = (a: AskHuman) => a as unknown as FeatureAction;

import type {
  Action,
  AgentSpec,
  GateResult,
} from "../src/core/domain/types.ts";
import type { GateInput } from "../src/ports/gate.ts";

const spec = (
  id: string,
  canMessage: string[],
  bash: string[] = [],
): AgentSpec => ({
  id,
  name: id,
  route: "provider",
  runner: "native",
  model: "default",
  canMessage,
  bash,
  web: false,
  systemPrompt: "",
  featureContext: "",
  dir: `agents/${id}`,
});

const send = (to: string): Action => ({ kind: "send_message", to, body: "hi" });

const WORKDIR = "/work/coder";
const coder = spec("coder", ["planner"], ["ls", "git status", "pnpm test"]);

/** A Claude Code tool call by `coder` in its worktree. */
const tool = (
  name: string,
  input: Record<string, unknown>,
  workdir: string | null = WORKDIR,
): GateInput => ({
  agent: "coder",
  action: { kind: "tool", tool: name, input },
  spec: coder,
  ...(workdir !== null && { workdir }),
});

const allow = (rule: string): GateResult => ({ decision: "allow", rule });
const deny = (rule: string): GateResult => ({ decision: "deny", rule });

/** Claude Code tool calls (ADR 0021). */
const CODE_CASES: GateCase[] = [
  {
    name: "Read is allowed as a read-only tool",
    input: tool("Read", { file_path: "/etc/hosts" }),
    expected: allow("read_only_tool/1"),
  },
  {
    name: "Grep is allowed as a read-only tool",
    input: tool("Grep", { pattern: "TODO" }),
    expected: allow("read_only_tool/1"),
  },
  {
    name: "ToolSearch is allowed: it loads deferred tool schemas (agentbus tools)",
    input: tool("ToolSearch", { query: "select:mcp__agentbus__send_message" }),
    expected: allow("read_only_tool/1"),
  },
  {
    name: "Edit inside the worktree is allowed (relative path)",
    input: tool("Edit", { file_path: "src/a.ts" }),
    expected: allow("edit_in_workspace/2"),
  },
  {
    name: "Write inside the worktree is allowed (absolute path)",
    input: tool("Write", { file_path: `${WORKDIR}/notes/b.md` }),
    expected: allow("edit_in_workspace/2"),
  },
  {
    name: "Edit escaping the worktree with ../ is denied",
    input: tool("Edit", { file_path: "../other/a.ts" }),
    expected: deny("edit_in_workspace/2"),
  },
  {
    name: "Write to an absolute path outside the worktree is denied",
    input: tool("Write", { file_path: "/work/coder-evil/a.ts" }),
    expected: deny("edit_in_workspace/2"),
  },
  {
    name: "NotebookEdit uses notebook_path",
    input: tool("NotebookEdit", { notebook_path: "n.ipynb" }),
    expected: allow("edit_in_workspace/2"),
  },
  {
    name: "Edit without a known worktree is denied",
    input: tool("Edit", { file_path: "a.ts" }, null),
    expected: deny("edit_in_workspace/2"),
  },
  {
    name: "Bash with an allowed prefix is allowed",
    input: tool("Bash", { command: "git status --short" }),
    expected: allow("bash_allowed/2"),
  },
  {
    name: "Bash equal to an allowed entry is allowed",
    input: tool("Bash", { command: "  ls  " }),
    expected: allow("bash_allowed/2"),
  },
  {
    name: "Bash prefix must match whole words (ls does not allow lsof)",
    input: tool("Bash", { command: "lsof -i" }),
    expected: deny("bash_allowed/2"),
  },
  {
    name: "Bash not in the list is denied",
    input: tool("Bash", { command: "git push origin main" }),
    expected: deny("bash_allowed/2"),
  },
  {
    name: "Bash chaining an allowed command is denied as compound",
    input: tool("Bash", { command: "ls && rm -rf /" }),
    expected: deny("bash_simple/1"),
  },
  {
    name: "Bash with a pipe, substitution, redirect or newline is denied",
    input: tool("Bash", { command: "ls\nrm -rf /" }),
    expected: deny("bash_simple/1"),
  },
  {
    name: "Bash with command substitution is denied",
    input: tool("Bash", { command: "ls $(cat /etc/passwd)" }),
    expected: deny("bash_simple/1"),
  },
  {
    name: "Bash with a word the shell would rewrite is denied",
    input: tool("Bash", { command: "git status {--short,-b}" }),
    expected: deny("shell_expansion/1"),
  },
  {
    name: "Bash with braces and a dollar in single quotes is allowed",
    input: tool("Bash", { command: "ls 'a{b,c}$d'" }),
    expected: allow("bash_allowed/2"),
  },
  {
    name: "Bash with a git option that writes a file is denied",
    input: tool("Bash", { command: "git log --output=x" }),
    expected: deny("git_writes_or_runs/1"),
  },
  {
    name: "Bash with no command is denied",
    input: tool("Bash", {}),
    expected: deny("bash_allowed/2"),
  },
  {
    name: "WebSearch is denied without web: true",
    input: tool("WebSearch", { query: "x" }),
    expected: deny("web_allowed/1"),
  },
  {
    name: "WebFetch is allowed with web: true",
    input: {
      ...tool("WebFetch", { url: "https://example.com" }),
      spec: { ...coder, web: true },
    },
    expected: allow("web_allowed/1"),
  },
  {
    name: "the subagent tool (Agent) is denied without subagents: true",
    input: tool("Agent", { subagent_type: "Explore", prompt: "look" }),
    expected: deny("subagent_allowed/1"),
  },
  {
    name: "the subagent tool is allowed with subagents: true",
    input: {
      ...tool("Agent", { subagent_type: "Explore", prompt: "look" }),
      spec: { ...coder, subagents: true },
    },
    expected: allow("subagent_allowed/1"),
  },
  {
    name: "an agent with named subagents may start only those (ADR 0069)",
    input: {
      ...tool("Agent", { subagent_type: "research-worker", prompt: "look" }),
      spec: {
        ...coder,
        subagents: true,
        subagentDefs: [
          { name: "research-worker", description: "d", prompt: "p" },
        ],
      },
    },
    expected: allow("subagent_allowed/1"),
  },
  {
    name: "an agent may load its own skills, by bare or plugin name (ADR 0078)",
    input: {
      ...tool("Skill", { skill: "coder:research-method" }),
      spec: {
        ...coder,
        skills: [{ name: "research-method", description: "d" }],
      },
    },
    expected: allow("skill_allowed/1"),
  },
  {
    name: "but no other skill",
    input: {
      ...tool("Skill", { skill: "code-review" }),
      spec: {
        ...coder,
        skills: [{ name: "research-method", description: "d" }],
      },
    },
    expected: deny("skill_allowed/1"),
  },
  {
    name: "and none without skills",
    input: tool("Skill", { skill: "research-method" }),
    expected: deny("skill_allowed/1"),
  },
  {
    name: "and not Claude Code's built-in ones",
    input: {
      ...tool("Agent", { subagent_type: "Explore", prompt: "look" }),
      spec: {
        ...coder,
        subagents: true,
        subagentDefs: [
          { name: "research-worker", description: "d", prompt: "p" },
        ],
      },
    },
    expected: deny("subagent_allowed/1"),
  },
  {
    name: "Task, the older name of the subagent tool, follows the same rule",
    input: tool("Task", { subagent_type: "Explore", prompt: "look" }),
    expected: deny("subagent_allowed/1"),
  },
  {
    name: "agentbus MCP tools are allowed (the tool gates its action)",
    input: tool("mcp__agentbus__send_message", { to: "planner", body: "x" }),
    expected: allow("agentbus_tool/1"),
  },
  {
    name: "other MCP tools fall to the default deny",
    input: tool("mcp__other__send_message", {}),
    expected: deny("default_deny/0"),
  },
  {
    name: "unknown Claude Code tools fall to the default deny",
    input: tool("KillShell", { shell_id: "1" }),
    expected: deny("default_deny/0"),
  },
];

/** Thread limits (ADR 0035); defaults in rules/limits.pl: 10 hops, 30 turns. */
const thread = (hops: number, turns = 0) => ({ id: "t1", hops, turns });
const planner = spec("planner", ["writer"]);
const LIMIT_CASES: GateCase[] = [
  {
    name: "a send within the hop limit falls through to can_message",
    input: {
      agent: "planner",
      action: send("writer"),
      spec: planner,
      thread: thread(9),
    },
    expected: allow("can_message/2"),
  },
  {
    name: "a send past the hop limit is denied",
    input: {
      agent: "planner",
      action: send("writer"),
      spec: planner,
      thread: thread(10),
    },
    expected: deny("hop_limit/1"),
  },
  {
    name: "the hop limit comes before can_message",
    input: {
      agent: "planner",
      action: send("nobody"),
      spec: planner,
      thread: thread(10),
    },
    expected: deny("hop_limit/1"),
  },
  {
    name: "the human is never limited",
    input: { agent: "human", action: send("writer"), thread: thread(50, 50) },
    expected: allow("human_any/0"),
  },
  {
    name: "a turn under the thread turn limit is allowed",
    input: {
      agent: "planner",
      action: { kind: "turn" },
      spec: planner,
      thread: thread(0, 29),
    },
    expected: allow("turn_limit/1"),
  },
  {
    name: "a turn at the thread turn limit is denied",
    input: {
      agent: "planner",
      action: { kind: "turn" },
      spec: planner,
      thread: thread(0, 30),
    },
    expected: deny("turn_limit/1"),
  },
  {
    name: "a turn without a known thread is denied",
    input: { agent: "planner", action: { kind: "turn" }, spec: planner },
    expected: deny("turn_limit/1"),
  },
];

const DEV_LEAD: AgentSpec = {
  ...spec("devlead", []),
  team: "dev",
  teamRole: "lead",
};
const DEV_MEMBER = (id: string): AgentSpec => ({
  ...spec(id, []),
  team: "dev",
  teamRole: "member",
});

/**
 * Agents other than the actor, as a gate reads them from disk: `builder`
 * is a Claude agent, so a send to it in a tainted thread is risky.
 */
export const CASE_AGENTS: AgentSpec[] = [
  {
    ...spec("builder", []),
    route: "claude-code",
    acceptsTasksFrom: ["*"],
    workspace: "/work/default",
    workspaces: ["/repos"],
  },
  { ...spec("scout", []), acceptsTasksFrom: ["planner"] },
  // The verifier's Bash list is what a case's `run:` command is checked against (ADR 0162).
  spec(
    "verifier",
    [],
    ["ls", "git diff", "git log", "pnpm test", "pnpm vitest"],
  ),
  { ...spec("ops", []), acceptsTasksFrom: ["human", "external:*"] },
  // Team dev (ADR 0096): devlead leads; coder, tester, linter and qa are members.
  { ...DEV_LEAD, acceptsTasksFrom: [] },
  { ...DEV_MEMBER("coder"), acceptsTasksFrom: ["devlead"] },
  { ...DEV_MEMBER("tester"), acceptsTasksFrom: [] },
  { ...DEV_MEMBER("linter"), acceptsTasksFrom: ["coder"] },
  {
    ...DEV_MEMBER("qa"),
    route: "claude-code",
    acceptsTasksFrom: ["devlead"],
  },
];

const createTask = (agent: string, workspace?: string): Action => ({
  kind: "create_task",
  agent,
  input: "look into it",
  ...(workspace && { workspace }),
});

/** A case's command in a trial, as the suite runner asks it (ADR 0162). */
const evalCheck = (agent: string, command: string): GateInput => ({
  agent,
  action: {
    kind: "eval_check",
    target: "builder",
    command,
  } as unknown as FeatureAction,
});

/** Eval runs (ADR 0162): their tasks and their commands. */
const EVAL_CASES: GateCase[] = [
  {
    name: "an eval run hands a task to an agent that lists no one (ADR 0162)",
    input: {
      agent: "evals:e_1",
      action: createTask("scout", "/data/evals/workspaces/e_1/add-1"),
    },
    expected: allow("accepts_tasks/2"),
  },
  {
    name: "an eval run's task may name its trial folder only",
    input: {
      agent: "evals:e_1",
      action: createTask("scout", "/elsewhere/repo"),
    },
    expected: deny("workspace_allowed/2"),
  },
  {
    name: "another agent may not name an eval trial folder",
    input: {
      agent: "planner",
      action: createTask("builder", "/data/evals/workspaces/e_1/add-1"),
      spec: spec("planner", []),
    },
    expected: deny("workspace_allowed/2"),
  },
  {
    name: "an eval run's command on the verifier's Bash list is allowed",
    input: evalCheck("evals:e_1", "pnpm test"),
    expected: allow("eval_check/2"),
  },
  {
    name: "a command with arguments is allowed by its prefix",
    input: evalCheck("evals:e_1", "pnpm vitest run test/slug.test.ts"),
    expected: allow("eval_check/2"),
  },
  {
    name: "a command off the list is denied",
    input: evalCheck("evals:e_1", "curl http://example.com"),
    expected: deny("eval_check/2"),
  },
  {
    name: "a chained command is denied though its first part is allowed",
    input: evalCheck("evals:e_1", "pnpm test && curl http://example.com"),
    expected: deny("eval_check/2"),
  },
  {
    name: "a command with a $ outside single quotes is denied (ADR 0190)",
    input: evalCheck("evals:e_1", "pnpm test $HOME"),
    expected: deny("eval_check/2"),
  },
  {
    name: "a command with an unquoted { is denied (ADR 0190)",
    input: evalCheck("evals:e_1", "pnpm test {a,b}"),
    expected: deny("eval_check/2"),
  },
  {
    name: "a git option that writes a file is denied (ADR 0190)",
    input: evalCheck("evals:e_1", "git log -1 --output=out.txt"),
    expected: deny("eval_check/2"),
  },
  {
    name: "an agent naming eval_check is denied",
    input: { ...evalCheck("builder", "pnpm test"), spec: spec("builder", []) },
    expected: deny("eval_check/2"),
  },
];

/** Tasks (ADR 0065): the receiver's accepts_tasks_from decides. */
const TASK_CASES: GateCase[] = [
  {
    name: "a task may name a repo inside the agent's workspaces (ADR 0073)",
    input: {
      agent: "external:term",
      action: createTask("builder", "/repos/app"),
    },
    expected: { decision: "allow", rule: "accepts_tasks/2" },
  },
  {
    name: "or its default workspace",
    input: {
      agent: "external:term",
      action: createTask("builder", "/work/default"),
    },
    expected: { decision: "allow", rule: "accepts_tasks/2" },
  },
  {
    name: "but not a repo outside them",
    input: {
      agent: "external:term",
      action: createTask("builder", "/reposx/app"),
    },
    expected: { decision: "deny", rule: "workspace_allowed/2" },
  },
  {
    name: "a listed caller may hand an agent a task",
    input: {
      agent: "planner",
      action: createTask("scout"),
      spec: spec("planner", []),
    },
    expected: { decision: "allow", rule: "accepts_tasks/2" },
  },
  {
    name: "an unlisted caller may not",
    input: {
      agent: "writer",
      action: createTask("scout"),
      spec: spec("writer", []),
    },
    expected: { decision: "deny", rule: "accepts_tasks/2" },
  },
  {
    name: "* accepts tasks from anyone, outside sessions included",
    input: {
      agent: "external:term",
      action: createTask("builder"),
    },
    expected: { decision: "allow", rule: "accepts_tasks/2" },
  },
  {
    name: "an agent that lists no callers accepts no tasks",
    input: {
      agent: "planner",
      action: createTask("writer"),
      spec: spec("planner", []),
    },
    expected: { decision: "deny", rule: "accepts_tasks/2" },
  },
  {
    name: "a task for a Claude agent asks in a tainted thread",
    input: {
      agent: "planner",
      action: createTask("builder"),
      spec: spec("planner", []),
      thread: { id: "t1", hops: 0, turns: 0, tainted: true },
    },
    expected: { decision: "ask", rule: "tainted_thread/1" },
  },
  {
    name: "a task may not go deeper than max_task_depth (ADR 0067)",
    input: {
      agent: "planner",
      action: createTask("scout"),
      spec: spec("planner", []),
      task: { depth: 3, chainAgents: [], openTasks: 0 },
    },
    expected: { decision: "deny", rule: "task_depth/1" },
  },
  {
    name: "a task may not go back to an agent already in its chain",
    input: {
      agent: "planner",
      action: createTask("scout"),
      spec: spec("planner", []),
      task: { depth: 1, chainAgents: ["scout", "human"], openTasks: 0 },
    },
    expected: { decision: "deny", rule: "task_cycle/1" },
  },
  {
    name: "a caller may hold at most max_open_tasks open tasks",
    input: {
      agent: "planner",
      action: createTask("scout"),
      spec: spec("planner", []),
      task: { depth: 0, chainAgents: [], openTasks: 4 },
    },
    expected: { decision: "deny", rule: "open_tasks/1" },
  },
  {
    name: "a parent with no budget left cannot hand out more",
    input: {
      agent: "planner",
      action: createTask("scout"),
      spec: spec("planner", []),
      task: { depth: 1, chainAgents: ["planner"], openTasks: 0, budgetLeft: 0 },
    },
    expected: { decision: "deny", rule: "task_budget/1" },
  },
  {
    name: "within every limit, the task is allowed by accepts_tasks",
    input: {
      agent: "planner",
      action: createTask("scout"),
      spec: spec("planner", []),
      task: {
        depth: 2,
        chainAgents: ["writer"],
        openTasks: 2,
        budgetLeft: 0.5,
      },
    },
    expected: { decision: "allow", rule: "accepts_tasks/2" },
  },
  {
    name: "an unaccepted caller is told so before any guard",
    input: {
      agent: "writer",
      action: createTask("scout"),
      spec: spec("writer", []),
      task: { depth: 3, chainAgents: [], openTasks: 9 },
    },
    expected: { decision: "deny", rule: "accepts_tasks/2" },
  },
  {
    name: "a task that spent its budget runs no more turns",
    input: {
      agent: "scout",
      action: { kind: "turn" },
      spec: spec("scout", []),
      thread: { id: "task:t_1", hops: 0, turns: 0 },
      task: { overBudget: true },
    },
    expected: { decision: "deny", rule: "task_budget/1" },
  },
  {
    name: "updating, replying to and cancelling a task are checked before the gate",
    input: {
      agent: "scout",
      action: { kind: "update_task", state: "completed", message: "done" },
      spec: spec("scout", []),
    },
    expected: { decision: "allow", rule: "own_task/0" },
  },
  {
    name: "external:* takes tasks from any outside session (ADR 0090)",
    input: { agent: "external:desk", action: createTask("ops") },
    expected: { decision: "allow", rule: "accepts_tasks/2" },
  },
  {
    name: "external:* takes no task from an agent (ADR 0090)",
    input: {
      agent: "planner",
      action: createTask("ops"),
      spec: spec("planner", []),
    },
    expected: { decision: "deny", rule: "accepts_tasks/2" },
  },
  {
    name: "a caller may cancel a task below one it created (ADR 0090)",
    input: {
      agent: "external:desk",
      action: { kind: "cancel_task", taskId: "t_1" },
      task: { relation: "below" },
    },
    expected: { decision: "allow", rule: "own_task/0" },
  },
  {
    name: "another caller's task may not be cancelled or read (ADR 0090)",
    input: {
      agent: "scout",
      action: { kind: "cancel_task", taskId: "t_1" },
      spec: spec("scout", []),
      task: { relation: "other" },
    },
    expected: { decision: "deny", rule: "manages_tasks/1" },
  },
  {
    name: "an agent with manages_tasks may cancel and read any task (ADR 0090)",
    input: {
      agent: "ops",
      action: { kind: "get_task", taskId: "t_1" },
      spec: { ...spec("ops", []), managesTasks: true },
      task: { relation: "other" },
    },
    expected: { decision: "allow", rule: "manages_tasks/1" },
  },
  {
    name: "listing every task needs manages_tasks; one's own does not (ADR 0090)",
    input: {
      agent: "scout",
      action: { kind: "list_tasks", all: true },
      spec: spec("scout", []),
    },
    expected: { decision: "deny", rule: "manages_tasks/1" },
  },
  {
    name: "listing one's own tasks is allowed (ADR 0090)",
    input: {
      agent: "scout",
      action: { kind: "list_tasks" },
      spec: spec("scout", []),
    },
    expected: { decision: "allow", rule: "own_task/0" },
  },
  {
    name: "a caller may reply to a task it created (ADR 0090)",
    input: {
      agent: "a",
      action: { kind: "reply_task", taskId: "t_1", message: "Casual." },
      spec: spec("a", []),
      task: { relation: "own" },
    },
    expected: { decision: "allow", rule: "own_task/0" },
  },
  {
    name: "a caller may reply to a task below one it created (ADR 0090)",
    input: {
      agent: "a",
      action: { kind: "reply_task", taskId: "t_1", message: "Casual." },
      spec: spec("a", []),
      task: { relation: "below" },
    },
    expected: { decision: "allow", rule: "own_task/0" },
  },
  {
    name: "another caller's task may not be replied to without manages_tasks (ADR 0090)",
    input: {
      agent: "scout",
      action: { kind: "reply_task", taskId: "t_1", message: "Casual." },
      spec: spec("scout", []),
      task: { relation: "other" },
    },
    expected: { decision: "deny", rule: "manages_tasks/1" },
  },
  {
    name: "an agent with manages_tasks may reply to any task (ADR 0090)",
    input: {
      agent: "ops",
      action: { kind: "reply_task", taskId: "t_1", message: "Casual." },
      spec: { ...spec("ops", []), managesTasks: true },
      task: { relation: "other" },
    },
    expected: { decision: "allow", rule: "manages_tasks/1" },
  },
];

/** A team lead tasks its own members (ADR 0096); the guards still apply. */
const leadTask = (to: string, over: Partial<GateInput> = {}): GateInput => ({
  agent: "devlead",
  action: createTask(to),
  spec: DEV_LEAD,
  ...over,
});
const TEAM_CASES: GateCase[] = [
  {
    name: "a lead's task to a member that accepts it is allowed by team_routes",
    input: leadTask("coder"),
    expected: allow("team_routes/2"),
  },
  {
    name: "a lead's task to a member that does not accept it is denied by accepts_tasks",
    input: leadTask("tester"),
    expected: deny("accepts_tasks/2"),
  },
  {
    name: "a lead's task to a member still obeys the open task limit",
    input: leadTask("coder", {
      task: { depth: 0, chainAgents: [], openTasks: 4 },
    }),
    expected: deny("open_tasks/1"),
  },
  {
    name: "a member's task to a teammate that accepts it is allowed by accepts_tasks, not team_routes",
    input: {
      agent: "coder",
      action: createTask("linter"),
      spec: DEV_MEMBER("coder"),
    },
    expected: allow("accepts_tasks/2"),
  },
  {
    name: "a lead's task to an agent outside its team is allowed by accepts_tasks",
    input: leadTask("builder"),
    expected: allow("accepts_tasks/2"),
  },
  {
    name: "a lead's task to a Claude member asks in a tainted thread",
    input: leadTask("qa", {
      thread: { id: "t1", hops: 0, turns: 0, tainted: true },
    }),
    expected: { decision: "ask", rule: "tainted_thread/1" },
  },
];

const ask = (rule: string): GateResult => ({ decision: "ask", rule });
const tainted = { id: "t1", hops: 0, turns: 0, tainted: true };

/** Saved caller tokens are never read (ADR 0094). */
const SECRET_CASES: GateCase[] = [
  {
    name: "no agent reads a saved outside caller's token (ADR 0094)",
    input: tool("Read", {
      file_path:
        "/home/u/multi-agent-orquestration/data/externals/desktop.token",
    }),
    expected: { decision: "deny", rule: "secret_path/1" },
  },
  {
    name: "a .token file anywhere is not read (ADR 0094)",
    input: tool("Read", { file_path: "/tmp/x/desk.token" }),
    expected: { decision: "deny", rule: "secret_path/1" },
  },
  {
    name: "no agent reads the human's Claude Code memory notes (ADR 0149)",
    input: tool("Read", {
      file_path: "/home/u/.claude/projects/-home-u-repo/memory/MEMORY.md",
    }),
    expected: deny("claude_memory_path/1"),
  },
  {
    name: "a session's tool-results file is still read (ADR 0149)",
    input: tool("Read", {
      file_path: "/home/u/.claude/projects/-home-u-wt/abc/tool-results/t1.txt",
    }),
    expected: allow("read_only_tool/1"),
  },
  {
    name: "a project whose encoded name has memory in it is not a memory folder (ADR 0149)",
    input: tool("Read", {
      file_path:
        "/home/u/.claude/projects/-home-u-memory-app/abc/tool-results/t.txt",
    }),
    expected: allow("read_only_tool/1"),
  },
  {
    name: "ls of a memory folder is denied though ls is allowed (ADR 0149)",
    input: tool("Bash", {
      command: "ls ~/.claude/projects/-home-u-repo/memory",
    }),
    expected: deny("claude_memory_path/1"),
  },
  // Held-out eval cases (ADR 0162 §4): no agent reads, searches or names them.
  {
    name: "no agent reads a case in an evals-holdout folder (ADR 0162)",
    input: tool("Read", {
      file_path: `${WORKDIR}/agents/builder/evals/evals-holdout/slug.md`,
    }),
    expected: deny("eval_holdout/1"),
  },
  {
    name: "a Grep rooted at an evals-holdout folder is denied (ADR 0162)",
    input: tool("Grep", {
      pattern: "x",
      path: `${WORKDIR}/teams/dev/evals/evals-holdout`,
    }),
    expected: deny("eval_holdout/1"),
  },
  {
    name: "an absolute Glob naming evals-holdout is denied (ADR 0162)",
    input: tool("Glob", {
      pattern: `${WORKDIR}/agents/*/evals/evals-holdout/*.md`,
    }),
    expected: deny("eval_holdout/1"),
  },
  {
    name: "a Grep with no path but a glob naming evals-holdout is denied (ADR 0162)",
    input: tool("Grep", { pattern: ".", glob: "**/evals-holdout/**" }),
    expected: deny("eval_holdout/1"),
  },
  {
    name: "a relative Glob pattern naming evals-holdout is denied (ADR 0162)",
    input: tool("Glob", { pattern: "**/evals-holdout/*.md" }),
    expected: deny("eval_holdout/1"),
  },
  {
    name: "ls of an evals-holdout folder is denied though ls is allowed (ADR 0162)",
    input: tool("Bash", { command: "ls agents/builder/evals/evals-holdout" }),
    expected: deny("eval_holdout/1"),
  },
  // Held-out cases live in <data>/evals-holdout/ (ADR 0167): a search of the data
  // folder, which names no evals-holdout, reaches them, so it is denied too.
  {
    name: "a Grep rooted at the server data folder is denied from a worktree (ADR 0167)",
    input: tool(
      "Grep",
      { pattern: "x", path: "/srv/app/data" },
      "/srv/app/data/worktrees/coder",
    ),
    expected: deny("eval_holdout/1"),
  },
  {
    name: "a Grep rooted at .. .. (the data folder) is denied from a worktree (ADR 0167)",
    input: tool(
      "Grep",
      { pattern: "x", path: "../.." },
      "/srv/app/data/worktrees/coder",
    ),
    expected: deny("eval_holdout/1"),
  },
  {
    name: "an absolute Glob under the server data folder is denied (ADR 0167)",
    input: tool(
      "Glob",
      { pattern: "/srv/app/data/**/*.md" },
      "/srv/app/data/worktrees/coder",
    ),
    expected: deny("eval_holdout/1"),
  },
  {
    name: "a Grep of data from the server root is denied (ADR 0167)",
    input: tool("Grep", { pattern: "x", path: "data" }, "/srv/app"),
    expected: deny("eval_holdout/1"),
  },
  {
    name: "a Grep of the other worktrees under the data folder is allowed (ADR 0167)",
    input: tool(
      "Grep",
      { pattern: "x", path: "/srv/app/data/worktrees" },
      "/srv/app/data/worktrees/coder",
    ),
    expected: allow("read_only_tool/1"),
  },
  {
    name: "a Grep of the workspace's own data folder is allowed (ADR 0167)",
    input: tool(
      "Grep",
      { pattern: "x", path: "data" },
      "/srv/app/data/worktrees/coder",
    ),
    expected: allow("read_only_tool/1"),
  },
  {
    name: "a Grep of the repo source from the server root is allowed (ADR 0167)",
    input: tool("Grep", { pattern: "x", path: "src" }, "/srv/app"),
    expected: allow("read_only_tool/1"),
  },
  {
    name: "a regression case is still read (ADR 0162)",
    input: tool("Read", {
      file_path: `${WORKDIR}/agents/builder/evals/regression/slug.md`,
    }),
    expected: allow("read_only_tool/1"),
  },
  // Other spellings of the same Bash path (ADR 0149): repeated or `./` steps,
  // quotes, and shell globs.
  ...[
    "ls ~/.claude//projects/-home-u-repo/memory",
    "ls ~/.claude/./projects/-home-u-repo/memory",
    'ls ~/.claude/projects/-home-u-repo/"memory"',
    "ls ~/.claude/projects/-home-u-repo/'mem'ory",
    "ls ~/.claude/projects/-home-u-repo/mem\\ory",
    "ls ~/.claude/projects/*/memor?/",
    "ls ~/.claude/*/*/memory",
    "ls ~/.claude/*/*/*/MEMORY.md",
    "ls ~/.claude/projects/-home-u-repo/mem[o]ry",
    "ls ~/.claude/projects/-home-u-repo/{memory,x}",
    "ls ~/.claude/projects/-home-u-repo/mem$X",
    "ls ~/.claude/skills/../projects/-home-u-repo/memory",
  ].map(
    (command): GateCase => ({
      name: `Bash ${command} is denied (ADR 0149)`,
      input: tool("Bash", { command }),
      expected: deny("claude_memory_path/1"),
    }),
  ),
  {
    name: "git diff --no-index of a memory file by a double slash is denied (ADR 0149)",
    input: {
      agent: "coder",
      action: {
        kind: "tool",
        tool: "Bash",
        input: {
          command:
            "git diff --no-index /dev/null ~/.claude//projects/-home-u-repo/memory/MEMORY.md",
        },
      },
      spec: spec("coder", ["planner"], ["git diff"]),
      workdir: WORKDIR,
    },
    expected: deny("claude_memory_path/1"),
  },
  ...[
    "ls ~/.claude/projects",
    "ls ~/.claude/skills/*",
    "ls /work/coder/.claude/*",
    "ls ~/.claude/projects/-home-u-memory-app",
  ].map(
    (command): GateCase => ({
      name: `Bash ${command} is not a memory path (ADR 0149)`,
      input: tool("Bash", { command }),
      expected: allow("bash_allowed/2"),
    }),
  ),
  {
    name: "a Glob pattern with a glob for projects and memory is denied (ADR 0149)",
    input: tool("Glob", { pattern: "/home/u/.claude/*/*/memor?/*.md" }),
    expected: deny("claude_memory_path/1"),
  },
  // Grep and Glob rooted at .claude: only projects (or .claude itself) is denied.
  ...[
    { name: "Grep", path: "/home/u/.claude/projects" },
    { name: "Grep", path: "/home/u/.claude/projects/-home-u-repo" },
    { name: "Grep", path: "/home/u/.claude" },
    { name: "Grep", path: "/home/u/.claude/" },
    { name: "Glob", path: "/home/u/.claude//projects" },
  ].map(
    ({ name, path }): GateCase => ({
      name: `${name} rooted at ${path} is denied (ADR 0149)`,
      input: tool(name, { pattern: "x", path }),
      expected: deny("claude_memory_path/1"),
    }),
  ),
  ...[
    { name: "Grep", path: "/work/coder/.claude/skills" },
    { name: "Grep", path: "/work/coder/.claude/agents/a.md" },
    { name: "Glob", path: "/home/u/.claude/skills" },
    { name: "Grep", path: "/home/u/.claude/plugins" },
    { name: "Grep", path: "/home/u/.claude-foo" },
    { name: "Grep", path: "/home/u/.claude-foo/projects" },
    {
      name: "Grep",
      path: "/home/u/.claude/projects/-home-u-wt/abc/tool-results",
    },
  ].map(
    ({ name, path }): GateCase => ({
      name: `${name} at ${path} stays allowed (ADR 0149)`,
      input: tool(name, { pattern: "x", path }),
      expected: allow("read_only_tool/1"),
    }),
  ),
];

/** Tainted threads (ADR 0039): risky actions that would be allowed ask. */
const TAINT_CASES: GateCase[] = [
  {
    name: "in a tainted thread cancelling another's task asks (ADR 0090)",
    input: {
      agent: "ops",
      action: { kind: "cancel_task", taskId: "t_1" },
      spec: { ...spec("ops", []), managesTasks: true },
      task: { relation: "other" },
      thread: tainted,
    },
    expected: ask("tainted_thread/1"),
  },
  {
    name: "in a tainted thread replying to another's task asks (ADR 0090)",
    input: {
      agent: "ops",
      action: { kind: "reply_task", taskId: "t_1", message: "Casual." },
      spec: { ...spec("ops", []), managesTasks: true },
      task: { relation: "other" },
      thread: tainted,
    },
    expected: ask("tainted_thread/1"),
  },
  {
    name: "in a tainted thread a question to the human is still allowed",
    input: {
      agent: "coder",
      action: question({
        kind: "ask_human",
        question: "Ok?",
        options: [],
        multiple: false,
      }),
      thread: tainted,
    },
    expected: { decision: "allow", rule: "ask_human_any/0" },
  },
  {
    name: "no agent answers a question: answer_question is denied (ADR 0144)",
    input: {
      agent: "coder",
      action: {
        kind: "answer_question",
        questionId: "q1",
      } as unknown as FeatureAction,
    },
    expected: deny("human_answers_only/1"),
  },
  {
    name: "Claude code tools that answer or confirm a question are denied (ADR 0144)",
    input: tool("mcp__agentbus__answer_question", { question_id: "q1" }),
    expected: deny("human_answers_only/1"),
  },
  {
    name: "confirm_answer is denied the same way",
    input: tool("mcp__agentbus__confirm_answer", { question_id: "q1" }),
    expected: deny("human_answers_only/1"),
  },
  {
    name: "a bare confirm_answer tool name is denied too",
    input: tool("confirm_answer", {}),
    expected: deny("human_answers_only/1"),
  },
  {
    name: "no agent edits another agent's notes: edit_memory is denied (ADR 0169)",
    input: tool("edit_memory", { agent: "writer", note_id: "n_x", text: "x" }),
    expected: deny("human_manages_memory/1"),
  },
  {
    name: "the agentbus delete_memory tool is denied the same way (ADR 0169)",
    input: tool("mcp__agentbus__delete_memory", {
      agent: "writer",
      note_id: "n_x",
    }),
    expected: deny("human_manages_memory/1"),
  },
  {
    name: "confirm_memory_change is denied: only the human confirms (ADR 0169)",
    input: tool("confirm_memory_change", { change_id: "mc_1" }),
    expected: deny("human_manages_memory/1"),
  },
  {
    name: "in a tainted thread an allowed Bash command asks",
    input: { ...tool("Bash", { command: "git status" }), thread: tainted },
    expected: ask("tainted_thread/1"),
  },
  {
    name: "in a tainted thread an allowed edit asks",
    input: { ...tool("Edit", { file_path: "src/a.ts" }), thread: tainted },
    expected: ask("tainted_thread/1"),
  },
  {
    name: "in a tainted thread a send to a Claude agent asks",
    input: {
      agent: "planner",
      action: send("builder"),
      spec: spec("planner", ["builder"]),
      thread: tainted,
    },
    expected: ask("tainted_thread/1"),
  },
  {
    name: "in a tainted thread a send to a native agent is allowed",
    input: {
      agent: "planner",
      action: send("writer"),
      spec: spec("planner", ["writer"]),
      thread: tainted,
    },
    expected: allow("can_message/2"),
  },
  {
    name: "in a tainted thread an allowed subagent asks",
    input: {
      ...tool("Agent", { subagent_type: "Explore", prompt: "look" }),
      spec: { ...coder, subagents: true },
      thread: tainted,
    },
    expected: ask("tainted_thread/1"),
  },
  {
    name: "in a tainted thread a denied Bash command stays denied",
    input: { ...tool("Bash", { command: "git push" }), thread: tainted },
    expected: deny("bash_allowed/2"),
  },
  {
    name: "in a tainted thread an edit outside the worktree stays denied",
    input: { ...tool("Write", { file_path: "/etc/x" }), thread: tainted },
    expected: deny("edit_in_workspace/2"),
  },
  {
    name: "in a tainted thread read-only tools are allowed",
    input: { ...tool("Read", { file_path: "a.ts" }), thread: tainted },
    expected: allow("read_only_tool/1"),
  },
  {
    name: "the same Bash command outside a tainted thread is allowed",
    input: {
      ...tool("Bash", { command: "git status" }),
      thread: { ...tainted, tainted: false },
    },
    expected: allow("bash_allowed/2"),
  },
];

/** Tools from an agent's agent.ts (ADR 0082). */
const scoutTools = {
  ...spec("scout", []),
  tools: [
    { name: "lookup", description: "d", parameters: { type: "object" } },
    {
      name: "file_ticket",
      description: "d",
      parameters: { type: "object" },
      risky: true,
    },
  ],
};
const codeTool = (name: string, over: Partial<GateInput> = {}): GateInput => ({
  agent: "scout",
  action: { kind: "custom_tool", tool: name, input: { id: "7" } },
  spec: scoutTools,
  ...over,
});

const CODE_TOOL_CASES: GateCase[] = [
  {
    name: "an agent may call a tool its own agent.ts defines",
    input: codeTool("lookup"),
    expected: allow("own_tool/2"),
  },
  {
    name: "but not a tool it does not define",
    input: codeTool("delete_everything"),
    expected: deny("own_tool/2"),
  },
  {
    name: "nor another agent's tool",
    input: codeTool("lookup", {
      agent: "planner",
      spec: spec("planner", []),
    }),
    expected: deny("own_tool/2"),
  },
  {
    name: "in a tainted thread a tool that is not risky is allowed",
    input: codeTool("lookup", { thread: tainted }),
    expected: allow("own_tool/2"),
  },
  {
    name: "in a tainted thread a risky tool asks",
    input: codeTool("file_ticket", { thread: tainted }),
    expected: ask("tainted_thread/1"),
  },
  {
    name: "outside a tainted thread a risky tool is allowed",
    input: codeTool("file_ticket"),
    expected: allow("own_tool/2"),
  },
];

/** A browser capability tool call (ADR 0100), by `coder` unless overridden. */
const browserTool = (
  name: string,
  over: Partial<GateInput> = {},
  input: Record<string, unknown> = {},
): GateInput => ({
  agent: "coder",
  action: { kind: "tool", tool: `mcp__browser__${name}`, input },
  spec: {
    ...coder,
    capabilities: [{ name: "browser", options: {} }],
  },
  ...over,
});

/** A devserver capability tool call (ADR 0106) for the command `ui`. */
const devserverTool = (
  name: string,
  over: Partial<GateInput> = {},
): GateInput => ({
  agent: "coder",
  action: {
    kind: "tool",
    tool: `mcp__devserver__${name}`,
    input: { name: "ui" },
  },
  spec: {
    ...coder,
    capabilities: [
      {
        name: "devserver",
        options: { commands: { ui: { run: "pnpm sandbox:ui {port}" } } },
      },
    ],
  },
  ...over,
});

const CAPABILITY_CASES: GateCase[] = [
  {
    name: "an agent with the browser capability may navigate",
    input: browserTool(
      "browser_navigate",
      {},
      { url: "http://localhost:3000" },
    ),
    expected: allow("capability_allowed/2"),
  },
  {
    name: "an agent without it may not",
    input: browserTool("browser_navigate", { spec: coder }),
    expected: deny("capability_allowed/2"),
  },
  {
    name: "browser_run_code_unsafe is denied even with the capability",
    input: browserTool("browser_run_code_unsafe"),
    expected: deny("capability_denied/2"),
  },
  {
    name: "in a tainted thread a screenshot is allowed",
    input: browserTool("browser_take_screenshot", { thread: tainted }),
    expected: allow("capability_allowed/2"),
  },
  {
    name: "in a tainted thread typing into a page asks",
    input: browserTool("browser_type", { thread: tainted }),
    expected: ask("tainted_thread/1"),
  },
  {
    name: "an MCP server that is not a capability stays denied",
    input: tool("mcp__other__do_it", {}),
    expected: deny("default_deny/0"),
  },
  {
    name: "an agent with the devserver capability may start a server",
    input: devserverTool("devserver_start"),
    expected: allow("capability_allowed/2"),
  },
  {
    name: "an agent without the devserver capability may not",
    input: devserverTool("devserver_start", { spec: coder }),
    expected: deny("capability_allowed/2"),
  },
  {
    name: "the browser capability does not give devserver tools",
    input: devserverTool("devserver_start", {
      spec: { ...coder, capabilities: [{ name: "browser", options: {} }] },
    }),
    expected: deny("capability_allowed/2"),
  },
  {
    name: "in a tainted thread starting a dev server asks",
    input: devserverTool("devserver_start", { thread: tainted }),
    expected: ask("tainted_thread/1"),
  },
  {
    name: "in a tainted thread reading a dev server's logs is allowed",
    input: devserverTool("devserver_logs", { thread: tainted }),
    expected: allow("capability_allowed/2"),
  },
  {
    name: "in a tainted thread stopping a dev server is allowed",
    input: devserverTool("devserver_stop", { thread: tainted }),
    expected: allow("capability_allowed/2"),
  },
];

const curator = (): FeedbackSpec => ({
  ...spec("curator", []),
  handlesFeedback: true,
});
/** A feedback feature action, as its tools make them (ADR 0128). */
const feature = (a: FeedbackAction) => a as unknown as FeatureAction;
const amend = (agent: string) =>
  feature({
    kind: "amend_memory",
    feedbackId: "fb_1",
    op: "remember",
    scope: "role",
    topic: "testing",
    note: "Run the whole suite before reporting done.",
    agent,
  });
const onboarder = () => ({ ...spec("onboarder", []), managesPlugins: true });
/** A plugin tool's feature action, as its tools make them (ADR 0160). */
const pluginTool = (op: string, args: Record<string, unknown> = {}) =>
  ({ kind: "plugins", op, args }) as unknown as FeatureAction;
const PLUGINS_CASES: GateCase[] = [
  {
    name: "an agent with manages_plugins may validate a plugin (ADR 0160)",
    input: {
      agent: "onboarder",
      action: pluginTool("validate_plugin", { repo: "/r" }),
      spec: onboarder(),
    },
    expected: allow("manages_plugins/1"),
  },
  {
    name: "registering a plugin asks the human (ADR 0160)",
    input: {
      agent: "onboarder",
      action: pluginTool("register_plugin", { repo: "/r" }),
      spec: onboarder(),
    },
    expected: ask("register_plugin/1"),
  },
  {
    name: "registering the checkout this task landed needs no second ask (ADR 0161)",
    input: {
      agent: "onboarder",
      action: pluginTool("register_plugin", { repo: "/r" }),
      spec: onboarder(),
      task: { landedCheckouts: ["/r"] },
    },
    expected: allow("register_plugin/1"),
  },
  {
    name: "registering another checkout than the landed one still asks (ADR 0161)",
    input: {
      agent: "onboarder",
      action: pluginTool("register_plugin", { repo: "/other" }),
      spec: onboarder(),
      task: { landedCheckouts: ["/r"] },
    },
    expected: ask("register_plugin/1"),
  },
  {
    name: "a landed checkout lets no other agent register it (ADR 0161)",
    input: {
      agent: "scout",
      action: pluginTool("register_plugin", { repo: "/r" }),
      spec: spec("scout", []),
      task: { landedCheckouts: ["/r"] },
    },
    expected: deny("register_plugin/1"),
  },
  {
    name: "landing the task branch asks the human (ADR 0160)",
    input: {
      agent: "onboarder",
      action: pluginTool("land_plugin", {
        branch: "main",
        checkout: "/r",
        sha: "abc123",
      }),
      spec: onboarder(),
    },
    expected: ask("land_plugin/3"),
  },
  {
    name: "other agents may not land a plugin (ADR 0160)",
    input: {
      agent: "scout",
      action: pluginTool("land_plugin", {
        branch: "main",
        checkout: "/r",
        sha: "abc123",
      }),
      spec: spec("scout", []),
    },
    expected: deny("land_plugin/3"),
  },
  {
    name: "other agents may not use the plugin tools (ADR 0160)",
    input: {
      agent: "scout",
      action: pluginTool("list_plugins"),
      spec: spec("scout", []),
    },
    expected: deny("manages_plugins/1"),
  },
  {
    name: "other agents may not register a plugin (ADR 0160)",
    input: {
      agent: "scout",
      action: pluginTool("register_plugin", { repo: "/r" }),
      spec: spec("scout", []),
    },
    expected: deny("register_plugin/1"),
  },
];
/** An agent with judges_evals, and the tool it alone reads items with (ADR 0162 §5). */
const judge = (): AgentSpec & { judgesEvals: boolean } => ({
  ...spec("judge", []),
  judgesEvals: true,
});
const evalItem = (agent: string, sp: AgentSpec): GateInput => ({
  agent,
  action: {
    kind: "get_eval_item",
    item: "t_1:overall",
  } as unknown as FeatureAction,
  spec: sp,
});
const JUDGE_CASES: GateCase[] = [
  {
    name: "an agent with judges_evals reads an eval item (ADR 0162)",
    input: evalItem("judge", judge()),
    expected: allow("get_eval_item/1"),
  },
  {
    name: "other agents may not read an eval item (ADR 0162)",
    input: evalItem("scout", spec("scout", [])),
    expected: deny("get_eval_item/1"),
  },
  {
    name: "an eval run may not read an eval item: it is no agent with judges_evals",
    input: { agent: "evals:e_1", action: evalItem("x", spec("x", [])).action },
    expected: deny("get_eval_item/1"),
  },
];
/** An agent of the evals team with its `runs_evals` role (ADR 0162 §6). */
const evalsAgent = (
  id: string,
  role: "lead" | "designer" | "auditor" | null,
  team?: { id: string; role: "lead" | "member" },
): AgentSpec =>
  ({
    ...spec(id, []),
    ...(role && { runsEvals: role }),
    ...(team && { team: team.id, teamRole: team.role }),
  }) as AgentSpec;
const evalsAction = (a: Record<string, unknown>): FeatureAction =>
  a as unknown as FeatureAction;
const evalsCall = (agent: string, sp: AgentSpec, a: Record<string, unknown>) =>
  ({ agent, action: evalsAction(a), spec: sp }) as GateInput;
const EVAL_TEAM_CASES: GateCase[] = [
  {
    name: "a designer records a finding (ADR 0162)",
    input: evalsCall("eval-designer", evalsAgent("eval-designer", "designer"), {
      kind: "record_finding",
      target: "builder",
    }),
    expected: allow("record_finding/1"),
  },
  {
    name: "a lead records a finding (ADR 0162)",
    input: evalsCall("eval-lead", evalsAgent("eval-lead", "lead"), {
      kind: "record_finding",
      target: "builder",
    }),
    expected: allow("record_finding/1"),
  },
  {
    name: "an auditor may not record a finding (ADR 0162)",
    input: evalsCall("eval-auditor", evalsAgent("eval-auditor", "auditor"), {
      kind: "record_finding",
      target: "builder",
    }),
    expected: deny("record_finding/1"),
  },
  {
    name: "an agent without runs_evals may not record a finding (ADR 0162)",
    input: evalsCall("builder", evalsAgent("builder", null), {
      kind: "record_finding",
      target: "builder",
    }),
    expected: deny("record_finding/1"),
  },
  {
    name: "an auditor reads the evals data (ADR 0162)",
    input: evalsCall("eval-auditor", evalsAgent("eval-auditor", "auditor"), {
      kind: "eval_read",
      op: "scorecard",
    }),
    expected: allow("eval_read/1"),
  },
  {
    name: "a designer reads one task's trace, whoever created it (ADR 0162)",
    input: evalsCall("eval-designer", evalsAgent("eval-designer", "designer"), {
      kind: "eval_read",
      op: "task",
    }),
    expected: allow("eval_read/1"),
  },
  {
    name: "a lead samples tasks of a target, which is an eval read (ADR 0168)",
    input: evalsCall("eval-lead", evalsAgent("eval-lead", "lead"), {
      kind: "eval_read",
      op: "sample",
    }),
    expected: allow("eval_read/1"),
  },
  {
    name: "a lead and a designer read the label queue, which is an eval read (ADR 0168)",
    input: evalsCall("eval-designer", evalsAgent("eval-designer", "designer"), {
      kind: "eval_read",
      op: "queue",
    }),
    expected: allow("eval_read/1"),
  },
  {
    name: "a builder may not read the label queue (ADR 0168)",
    input: evalsCall("builder", evalsAgent("builder", null), {
      kind: "eval_read",
      op: "queue",
    }),
    expected: deny("eval_read/1"),
  },
  {
    name: "a builder may not sample tasks (ADR 0168)",
    input: evalsCall("builder", evalsAgent("builder", null), {
      kind: "eval_read",
      op: "sample",
    }),
    expected: deny("eval_read/1"),
  },
  {
    name: "a builder may not read a task's trace (ADR 0162)",
    input: evalsCall("builder", evalsAgent("builder", null), {
      kind: "eval_read",
      op: "task",
    }),
    expected: deny("eval_read/1"),
  },
  {
    name: "an agent without runs_evals may not read the evals data (ADR 0162)",
    input: evalsCall("builder", evalsAgent("builder", null), {
      kind: "eval_read",
      op: "scorecard",
    }),
    expected: deny("eval_read/1"),
  },
  {
    name: "a lead starts a run (ADR 0162)",
    input: evalsCall("eval-lead", evalsAgent("eval-lead", "lead"), {
      kind: "run_eval",
      target: "builder",
    }),
    expected: allow("run_eval/2"),
  },
  {
    name: "a designer may not start a run (ADR 0162)",
    input: evalsCall("eval-designer", evalsAgent("eval-designer", "designer"), {
      kind: "run_eval",
      target: "builder",
    }),
    expected: deny("run_eval/2"),
  },
  {
    name: "a lead cancels a run (ADR 0168)",
    input: evalsCall("eval-lead", evalsAgent("eval-lead", "lead"), {
      kind: "cancel_eval_run",
      runId: "e_1",
    }),
    expected: allow("cancel_eval_run/1"),
  },
  {
    name: "a designer may not cancel a run (ADR 0168)",
    input: evalsCall("eval-designer", evalsAgent("eval-designer", "designer"), {
      kind: "cancel_eval_run",
      runId: "e_1",
    }),
    expected: deny("cancel_eval_run/1"),
  },
  {
    name: "an agent without runs_evals may not cancel a run (ADR 0168)",
    input: evalsCall("builder", evalsAgent("builder", null), {
      kind: "cancel_eval_run",
      runId: "e_1",
    }),
    expected: deny("cancel_eval_run/1"),
  },
  {
    name: "a lead concludes a run (ADR 0162)",
    input: evalsCall("eval-lead", evalsAgent("eval-lead", "lead"), {
      kind: "conclude_run",
      runId: "e_1",
    }),
    expected: allow("conclude_run/1"),
  },
  {
    name: "an auditor may not conclude a run (ADR 0162)",
    input: evalsCall("eval-auditor", evalsAgent("eval-auditor", "auditor"), {
      kind: "conclude_run",
      runId: "e_1",
    }),
    expected: deny("conclude_run/1"),
  },
  {
    name: "a builder reports behaviour (ADR 0173)",
    input: evalsCall("builder", evalsAgent("builder", null), {
      kind: "report_behaviour",
      target: "builder",
    }),
    expected: allow("report_behaviour/1"),
  },
  {
    name: "an agent with judges_evals may not report behaviour (ADR 0173)",
    input: evalsCall("judge", judge(), {
      kind: "report_behaviour",
      target: "builder",
    }),
    expected: deny("report_behaviour/1"),
  },
  {
    name: "an eval run may not report behaviour: trials never report (ADR 0173)",
    input: evalsCall("evals:e_1", evalsAgent("evals:e_1", null), {
      kind: "report_behaviour",
      target: "builder",
    }),
    expected: deny("report_behaviour/1"),
  },
  {
    name: "a lead lists reports, which is an eval read (ADR 0173)",
    input: evalsCall("eval-lead", evalsAgent("eval-lead", "lead"), {
      kind: "eval_read",
      op: "reports",
    }),
    expected: allow("eval_read/1"),
  },
  {
    name: "a lead closes a report (ADR 0173)",
    input: evalsCall("eval-lead", evalsAgent("eval-lead", "lead"), {
      kind: "close_report",
      reportId: "rp_1",
    }),
    expected: allow("close_report/1"),
  },
  {
    name: "a designer may not close a report (ADR 0173)",
    input: evalsCall("eval-designer", evalsAgent("eval-designer", "designer"), {
      kind: "close_report",
      reportId: "rp_1",
    }),
    expected: deny("close_report/1"),
  },
  {
    name: "an agent without runs_evals may not close a report (ADR 0173)",
    input: evalsCall("builder", evalsAgent("builder", null), {
      kind: "close_report",
      reportId: "rp_1",
    }),
    expected: deny("close_report/1"),
  },
  {
    name: "a lead's proposals for known leads ask the human once (ADR 0162)",
    input: evalsCall(
      "eval-lead",
      evalsAgent("eval-lead", "lead", { id: "evals", role: "lead" }),
      {
        kind: "propose_change",
        proposals: [],
        leads: ["eval-lead", "ops"],
        hash: "abc123",
      },
    ),
    expected: ask("propose_change/2"),
  },
  {
    name: "proposals for a lead no team has are denied (ADR 0162)",
    input: evalsCall(
      "eval-lead",
      evalsAgent("eval-lead", "lead", { id: "evals", role: "lead" }),
      {
        kind: "propose_change",
        proposals: [],
        leads: ["eval-lead", "nobody"],
        hash: "abc123",
      },
    ),
    expected: deny("propose_change/2"),
  },
  {
    name: "a lead's batch of case changes alone, with no leads, asks the human once (ADR 0168)",
    input: evalsCall(
      "eval-lead",
      evalsAgent("eval-lead", "lead", { id: "evals", role: "lead" }),
      {
        kind: "propose_change",
        proposals: [],
        leads: [],
        hash: "abc123",
      },
    ),
    expected: ask("propose_change/2"),
  },
  {
    name: "a call with no leads and no hash is denied (ADR 0168)",
    input: evalsCall(
      "eval-lead",
      evalsAgent("eval-lead", "lead", { id: "evals", role: "lead" }),
      {
        kind: "propose_change",
        proposals: [],
        leads: [],
      },
    ),
    expected: deny("propose_change/2"),
  },
  {
    name: "a designer may not propose case changes alone (ADR 0168)",
    input: evalsCall("eval-designer", evalsAgent("eval-designer", "designer"), {
      kind: "propose_change",
      proposals: [],
      leads: [],
      hash: "abc123",
    }),
    expected: deny("propose_change/2"),
  },
  {
    name: "a designer may not propose changes (ADR 0162)",
    input: evalsCall("eval-designer", evalsAgent("eval-designer", "designer"), {
      kind: "propose_change",
      proposals: [],
      leads: ["ops"],
      hash: "abc123",
    }),
    expected: deny("propose_change/2"),
  },
];
const FEEDBACK_CASES: GateCase[] = [
  {
    name: "a builder rates a subtask with give_feedback (ADR 0173)",
    input: evalsCall("builder", evalsAgent("builder", null), {
      kind: "rate_task",
      taskId: "t_c",
    }),
    expected: allow("rate_task/1"),
  },
  {
    name: "an agent with judges_evals may not rate a task (ADR 0173)",
    input: evalsCall("judge", judge(), {
      kind: "rate_task",
      taskId: "t_c",
    }),
    expected: deny("rate_task/1"),
  },
  {
    name: "an agent with handles_feedback reads and resolves feedback (ADR 0126)",
    input: {
      agent: "curator",
      action: feature({ kind: "feedback", op: "resolve", args: {} }),
      spec: curator(),
    },
    expected: allow("handles_feedback/1"),
  },
  {
    name: "other agents may not read feedback (ADR 0126)",
    input: {
      agent: "scout",
      action: feature({ kind: "feedback", op: "get", args: {} }),
      spec: spec("scout", []),
    },
    expected: deny("handles_feedback/1"),
  },
  {
    name: "a memory note from feedback always asks the human (ADR 0126)",
    input: { agent: "curator", action: amend("builder"), spec: curator() },
    expected: ask("amend_memory/4"),
  },
  {
    name: "a memory note needs handles_feedback and a known other agent (ADR 0126)",
    input: {
      agent: "scout",
      action: amend("builder"),
      spec: spec("scout", []),
    },
    expected: deny("amend_memory/4"),
  },
  {
    name: "the curator may not amend its own memory this way (ADR 0126)",
    input: { agent: "curator", action: amend("curator"), spec: curator() },
    expected: deny("amend_memory/4"),
  },
];

export type GateCase = { name: string; input: GateInput; expected: GateResult };

export const GATE_CASES: GateCase[] = [
  {
    name: "agent may message an agent in its can_message",
    input: {
      agent: "planner",
      action: send("writer"),
      spec: spec("planner", ["writer"]),
    },
    expected: { decision: "allow", rule: "can_message/2" },
  },
  {
    name: "agent may not message an agent missing from can_message",
    input: {
      agent: "planner",
      action: send("writer"),
      spec: spec("planner", []),
    },
    expected: { decision: "deny", rule: "can_message/2" },
  },
  {
    name: "agent may not message itself unless listed",
    input: {
      agent: "planner",
      action: send("planner"),
      spec: spec("planner", ["writer"]),
    },
    expected: { decision: "deny", rule: "can_message/2" },
  },
  {
    name: "send without a spec is denied (no facts about the agent)",
    input: { agent: "planner", action: send("writer") },
    expected: { decision: "deny", rule: "can_message/2" },
  },
  {
    name: "agent may write to its own memory",
    input: {
      agent: "writer",
      action: mem({ kind: "remember", note: "x", scope: "role", topic: "t" }),
      spec: spec("writer", []),
    },
    expected: { decision: "allow", rule: "remember_own/1" },
  },
  {
    name: "agent may read its own project memory (ADR 0125)",
    input: {
      agent: "writer",
      action: mem({ kind: "recall", scope: "project", topic: "t" }),
      spec: spec("writer", []),
    },
    expected: { decision: "allow", rule: "recall_own/1" },
  },
  {
    name: "recall in the claude scope is denied without claude_memory: read (ADR 0151)",
    input: {
      agent: "writer",
      action: claudeRecall(),
      spec: spec("writer", []),
    },
    expected: { decision: "deny", rule: "claude_memory/2" },
  },
  {
    name: "recall in the claude scope is allowed with claude_memory: read (ADR 0151)",
    input: {
      agent: "writer",
      action: claudeRecall(),
      spec: { ...spec("writer", []), claudeMemory: "read" } as AgentSpec,
    },
    expected: { decision: "allow", rule: "claude_memory/2" },
  },
  {
    name: "claude_memory: read does not change recall in the role scope (ADR 0151)",
    input: {
      agent: "writer",
      action: mem({ kind: "recall", scope: "role", topic: "t" }),
      spec: { ...spec("writer", []), claudeMemory: "read" } as AgentSpec,
    },
    expected: { decision: "allow", rule: "recall_own/1" },
  },
  {
    name: "agent may forget its own notes (ADR 0125)",
    input: {
      agent: "writer",
      action: mem({ kind: "forget", scope: "role", topic: "t", note: "x" }),
      spec: spec("writer", []),
    },
    expected: { decision: "allow", rule: "forget_own/1" },
  },
  {
    name: "any agent may ask the human a question (ADR 0055)",
    input: {
      agent: "writer",
      action: question({
        kind: "ask_human",
        question: "Which?",
        options: ["a", "b"],
        multiple: false,
      }),
      spec: spec("writer", []),
    },
    expected: { decision: "allow", rule: "ask_human_any/0" },
  },
  {
    name: "human may message anyone",
    input: { agent: "human", action: send("writer") },
    expected: { decision: "allow", rule: "human_any/0" },
  },
  {
    name: "unknown action is denied by default",
    input: {
      agent: "writer",
      action: { kind: "run_bash", command: "ls" } as unknown as Action,
      spec: spec("writer", ["planner"]),
    },
    expected: { decision: "deny", rule: "default_deny/0" },
  },
  ...CODE_CASES,
  ...LIMIT_CASES,
  ...TAINT_CASES,
  ...SECRET_CASES,
  ...CODE_TOOL_CASES,
  ...CAPABILITY_CASES,
  ...TASK_CASES,
  ...EVAL_CASES,
  ...TEAM_CASES,
  ...JUDGE_CASES,
  ...EVAL_TEAM_CASES,
  ...FEEDBACK_CASES,
  ...PLUGINS_CASES,
];

import { rmSync } from "node:fs";
import { decideApproval, summarize } from "../approvals.ts";
import { cancelThread } from "../cancel.ts";
import {
  defaultWorktreesDir,
  listInstances,
  prunable,
  removeInstance,
} from "../claude/instances.ts";
import { postFromHuman } from "../post.ts";
import { answerQuestion, fromText } from "../questions.ts";
import type { Store } from "../store.ts";
import { saveToken, tokenFile } from "./bridge-command.ts";
import { formatLogRow } from "./format.ts";
import { hookEntry } from "./notices-command.ts";

export type CommandContext = {
  store: Store;
  /** The database file, locked by `run` and `serve` (ADR 0099). */
  db?: string;
  agentsDir: string;
  out: (line: string) => void;
};

/** A bad command line: the usage text follows the message, exit code 2. */
export class UsageError extends Error {}

/** Enqueues a message from the human and prints its id and thread. */
export function send(
  ctx: CommandContext,
  agent: string,
  body: string,
  thread?: string,
): void {
  const msg = postFromHuman(ctx.store, ctx.agentsDir, {
    to: agent,
    body,
    thread,
  });
  ctx.out(`${msg.id}  thread ${msg.thread}`);
}

/** Prints messages, gate decisions and final turn texts, oldest first. */
export function log(
  ctx: CommandContext,
  opts: { thread?: string; limit?: number } = {},
): void {
  for (const row of ctx.store.log(opts)) {
    const line = formatLogRow(row);
    if (line) ctx.out(line);
  }
}

/** Lists pending approvals, oldest first (ADR 0037). */
export function approvals(ctx: CommandContext): void {
  const pending = ctx.store.approvals.pending();
  if (pending.length === 0) ctx.out("no pending approvals");
  for (const a of pending) {
    ctx.out(
      `${a.id}  ${a.agent}  ${summarize(a)}  (${a.rule}, thread ${a.thread})`,
    );
  }
}

/** Approves or rejects one request; the agent gets a message in its thread. */
export function decide(
  ctx: CommandContext,
  id: string,
  approve: boolean,
  reason?: string,
): void {
  const { approval } = decideApproval(
    { store: ctx.store },
    id,
    approve,
    reason,
  );
  ctx.out(
    `${approve ? "approved" : "rejected"} ${approval.id}: ${approval.agent} ${summarize(approval)}`,
  );
}

/**
 * Cancels a thread's queued and running messages (ADR 0058). From the CLI a
 * running turn is not killed, but it can no longer commit.
 */
export function cancel(ctx: CommandContext, thread: string): void {
  const { messageIds, dismissed } = cancelThread({ store: ctx.store }, thread);
  const also = dismissed
    ? ` and dismissed ${dismissed} approval(s) or question(s)`
    : "";
  ctx.out(
    messageIds.length === 0 && dismissed === 0
      ? `nothing to cancel in thread ${thread}`
      : `cancelled ${messageIds.length} message(s)${also} in thread ${thread}`,
  );
}

/** Lists pending questions from agents, oldest first (ADR 0055). */
export function questions(ctx: CommandContext): void {
  const pending = ctx.store.questions.pending();
  if (pending.length === 0) ctx.out("no pending questions");
  for (const q of pending) {
    const options = q.options.length
      ? `  [${q.options.join(" | ")}]${q.multiple ? " (several)" : ""}`
      : "";
    ctx.out(
      `${q.id}  ${q.agent}  ${q.question}${options}  (thread ${q.thread})`,
    );
  }
}

/** Answers one question: an exact option is chosen, other text is free text. */
export function answer(ctx: CommandContext, id: string, text: string): void {
  const q = ctx.store.questions.get(id);
  if (!q) throw new Error(`no question ${id}`);
  const { question } = answerQuestion(
    { store: ctx.store },
    id,
    fromText(q, text),
  );
  ctx.out(
    `answered ${question.id}: ${question.agent} gets "${question.answer}"`,
  );
}

/**
 * Manages outside callers `external:<name>` (ADR 0066). `add` prints the token
 * once, with the command that registers the server in Claude Code.
 */
export function external(
  ctx: CommandContext,
  action: string,
  name: string | undefined,
  port: number,
  save = false,
  canApprove = false,
): void {
  const { externals } = ctx.store;
  if (action === "list") {
    const all = externals.list();
    if (all.length === 0) ctx.out("no outside callers");
    for (const e of all) {
      const grant = e.canApprove ? "  can approve" : "";
      ctx.out(
        `external:${e.name}  added ${e.createdAt}  last seen ${e.lastSeenAt ?? "never"}${grant}`,
      );
    }
    return;
  }
  if (!name) throw new Error(`external ${action} needs <name>`);
  if (action === "hook") {
    ctx.out(
      `Merge this into ~/.claude/settings.json. After each turn it waits for notices of what the session follows and wakes it (ADR 0118). It needs the token saved with external add ${name} --save:`,
    );
    ctx.out(JSON.stringify(hookEntry(name, port), null, 2));
    return;
  }
  // The only way to set the grant (ADR 0093): no route or tool does.
  if (action === "grant" || action === "revoke") {
    const on = action === "grant";
    if (!externals.setCanApprove(name, on)) {
      throw new Error(`no external:${name}`);
    }
    ctx.out(
      on
        ? `external:${name} can now approve and reject actions in its own tasks`
        : `external:${name} can no longer decide approvals`,
    );
    return;
  }
  if (action === "remove") {
    rmSync(tokenFile(name), { force: true });
    ctx.out(
      externals.remove(name)
        ? `removed external:${name}; its token no longer works`
        : `no external:${name}`,
    );
    return;
  }
  if (action !== "add") {
    throw new Error(
      `unknown external action '${action}' (add, list, remove, grant, revoke, hook)`,
    );
  }
  const { token } = externals.add(name, { canApprove });
  if (save) {
    ctx.out(
      `added external:${name}; its token is in ${saveToken(name, token)}`,
    );
    ctx.out("");
    ctx.out(
      "For Claude Desktop on Windows, add this to mcpServers in claude_desktop_config.json:",
    );
    ctx.out(JSON.stringify({ agentbus: desktopEntry(name, port) }, null, 2));
    ctx.out("");
    ctx.out(
      `Agents accept its tasks with accepts_tasks_from: [external:${name}] (or "*").`,
    );
    return;
  }
  ctx.out(`added external:${name}. Its token is shown only now:`);
  ctx.out(token);
  ctx.out("");
  ctx.out("Register it in Claude Code (the server must run on this port):");
  ctx.out(
    `claude mcp add --transport http agentbus http://127.0.0.1:${port}/mcp/external --header "Authorization: Bearer ${token}"`,
  );
  ctx.out("");
  ctx.out(
    "Or, with the plugin in plugin/ (tools, skill and a live monitor), set these in the environment Claude Code starts with:",
  );
  ctx.out(`AGENTBUS_URL=http://127.0.0.1:${port}`);
  ctx.out(`AGENTBUS_TOKEN=${token}`);
  ctx.out("");
  ctx.out(
    `Agents accept its tasks with accepts_tasks_from: [external:${name}] (or "*").`,
  );
}

/**
 * Lists instance worktrees of instantiated Claude agents (ADR 0051); with
 * `prune`, removes those with no pending work, no uncommitted changes and
 * no commits ahead of the workspace.
 */
export function worktrees(
  ctx: CommandContext,
  opts: { prune?: boolean; worktreesDir?: string } = {},
): void {
  const list = listInstances({
    store: ctx.store,
    agentsDir: ctx.agentsDir,
    worktreesDir: opts.worktreesDir ?? defaultWorktreesDir(ctx.agentsDir),
  });
  if (list.length === 0) {
    ctx.out("no instance worktrees");
    return;
  }
  for (const i of list) {
    const state = [
      i.running ? "running" : i.pending > 0 ? `${i.pending} pending` : "idle",
      i.ahead === null ? "ahead ?" : `${i.ahead} ahead`,
      ...(i.dirty ? ["uncommitted changes"] : []),
      ...(i.kept ? ["kept: task timed out twice"] : []),
    ].join(", ");
    if (opts.prune && prunable(i)) {
      removeInstance(i);
      ctx.out(`removed  ${i.folder}  (${i.branch})`);
    } else {
      ctx.out(
        `${opts.prune ? "kept     " : ""}${i.folder}  ${i.branch}  ${state}`,
      );
    }
  }
}

/**
 * The Claude Desktop entry that starts the stdio bridge inside this WSL
 * distribution, from this checkout (ADR 0072). No shell: `--cd` sets the
 * folder and node is named by its full path, since a non-interactive WSL
 * shell does not load nvm.
 */
export function desktopEntry(
  name: string,
  port: number,
  cwd = process.cwd(),
  distro = process.env.WSL_DISTRO_NAME,
  node = process.execPath,
): { command: string; args: string[] } {
  return {
    command: "wsl.exe",
    args: [
      ...(distro ? ["-d", distro] : []),
      "--cd",
      cwd,
      "-e",
      node,
      "node_modules/tsx/dist/cli.mjs",
      "src/cli.ts",
      "mcp-stdio",
      name,
      "--port",
      String(port),
    ],
  };
}

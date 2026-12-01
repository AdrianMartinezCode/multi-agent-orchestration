import { isAbsolute, relative, resolve } from "node:path";
import type { GateInput, Rule } from "./gate.ts";

/** Claude Code tools that only read or plan. */
const READ_ONLY_TOOLS = new Set([
  "Read",
  "Glob",
  "Grep",
  "LS",
  "TodoWrite",
  // Loads deferred tool schemas (agentbus tools are deferred); runs nothing.
  "ToolSearch",
]);

/** Claude Code tools that write a file, and the input key holding its path. */
const EDIT_TOOLS: Record<string, string> = {
  Edit: "file_path",
  Write: "file_path",
  MultiEdit: "file_path",
  NotebookEdit: "notebook_path",
};

/** Claude Code tools that reach the internet; allowed only with `web: true` (ADR 0030). */
const WEB_TOOLS = new Set(["WebSearch", "WebFetch"]);

/** Shell syntax that chains, pipes, substitutes or redirects. */
const COMPOUND = /[;&|`<>\n]|\$\(/;

/** The Claude Code tool call in the input, or null for any other action. */
function toolCall(input: GateInput) {
  return input.action.kind === "tool" ? input.action : null;
}

/** The raw Bash command, "" when missing, or null when the call is not Bash. */
function command(input: GateInput): string | null {
  const call = toolCall(input);
  if (call?.tool !== "Bash") return null;
  const cmd = call.input.command;
  return typeof cmd === "string" ? cmd : "";
}

const squash = (s: string) => s.trim().replace(/\s+/g, " ");

/** True when `path` resolves inside `dir` (no symlink resolution). */
export function isInside(dir: string, path: string): boolean {
  const rel = relative(dir, resolve(dir, path));
  return rel === "" || (!rel.startsWith("..") && !isAbsolute(rel));
}

/** True when `cmd` is `prefix` or starts with `prefix` followed by a space. */
export function matchesPrefix(cmd: string, prefix: string): boolean {
  const c = squash(cmd);
  const p = squash(prefix);
  return c === p || c.startsWith(`${p} `);
}

/** Rules for Claude Code tool calls (ADR 0021), after the native ones in `gate.ts`. */
export const CODE_RULES: Rule[] = [
  {
    name: "read_only_tool/1",
    decide: (input) =>
      READ_ONLY_TOOLS.has(toolCall(input)?.tool ?? "") ? "allow" : null,
  },
  {
    name: "edit_in_workspace/2",
    decide: (input) => {
      const call = toolCall(input);
      const key = call && EDIT_TOOLS[call.tool];
      if (!call || !key) return null;
      const path = call.input[key];
      if (typeof path !== "string" || !input.workdir) return "deny";
      return isInside(input.workdir, path) ? "allow" : "deny";
    },
  },
  {
    name: "bash_simple/1",
    decide: (input) => {
      const cmd = command(input);
      return cmd !== null && COMPOUND.test(cmd) ? "deny" : null;
    },
  },
  {
    name: "bash_allowed/2",
    decide: (input) => {
      const cmd = command(input);
      if (cmd === null) return null;
      const allowed = input.spec?.bash ?? [];
      return squash(cmd) !== "" && allowed.some((p) => matchesPrefix(cmd, p))
        ? "allow"
        : "deny";
    },
  },
  {
    name: "web_allowed/1",
    decide: (input) => {
      if (!WEB_TOOLS.has(toolCall(input)?.tool ?? "")) return null;
      return input.spec?.web ? "allow" : "deny";
    },
  },
  {
    name: "agentbus_tool/1",
    decide: (input) =>
      toolCall(input)?.tool.startsWith("mcp__agentbus__") ? "allow" : null,
  },
];

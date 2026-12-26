// agy's tool calls as the Claude tool names and inputs the rules decide on
// (docs/plan/antigravity-cli/spec.md, "Tool map"). Only names and arguments
// seen or documented are mapped; anything else is a deny that names it.
import { existsSync, lstatSync, realpathSync } from "node:fs";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";

export type MappedCall =
  | { tool: string; input: Record<string, unknown> }
  | { deny: string };

type Args = Record<string, unknown>;

export const isRecord = (v: unknown): v is Args =>
  typeof v === "object" && v !== null && !Array.isArray(v);

/** What an argument must be: its test, and the words for a denial. */
const KINDS = {
  text: [
    (v: unknown) => typeof v === "string" && v !== "",
    "a non-empty string",
  ],
  string: [(v: unknown) => typeof v === "string", "a string"],
  boolean: [(v: unknown) => typeof v === "boolean", "a boolean"],
  number: [(v: unknown) => typeof v === "number", "a number"],
  object: [isRecord, "an object"],
  off: [(v: unknown) => v === false, "false or absent"],
} satisfies Record<string, [(v: unknown) => boolean, string]>;

type Kind = keyof typeof KINDS;

type Tool = {
  required: Record<string, Kind>;
  optional?: Record<string, Kind>;
  /** The Claude tool and input, from checked arguments. */
  claude: (args: Args, path: string) => MappedCall;
};

/** A tool on one file; its `Path` arrives checked and absolute. */
const fileTool = (
  tool: string,
  {
    required,
    optional = {},
    input,
  }: Partial<Pick<Tool, "required" | "optional">> & {
    /** The rest of the Claude input, beside `file_path`. */
    input?: (args: Args) => Args;
  } = {},
): Tool => ({
  required: { Path: "text", ...required },
  optional,
  claude: (args, path) => ({
    tool,
    input: { file_path: path, ...input?.(args) },
  }),
});

const BUS = "bus_turn";
/** The other way agy names a tool of our MCP server. */
const BUS_PREFIX = `mcp_${BUS}_`;
const AGENTBUS = "mcp__agentbus__";
const MCP_TOOL_NAME = /^[A-Za-z0-9_-]+$/;

const agentbus = (name: string, input: Args): MappedCall =>
  MCP_TOOL_NAME.test(name)
    ? { tool: `${AGENTBUS}${name}`, input }
    : { deny: `'${name}' is not an MCP tool name` };

const TOOLS: Record<string, Tool> = {
  run_command: {
    required: { CommandLine: "text" },
    optional: {
      WaitMsBeforeAsync: "number",
      NotificationTimeoutSeconds: "number",
      IsDaemon: "off",
      BypassSandbox: "off",
    },
    claude: ({ CommandLine }) => ({
      tool: "Bash",
      input: { command: CommandLine },
    }),
  },
  read_file: fileTool("Read", {
    optional: { StartLine: "number", EndLine: "number" },
  }),
  write_file: fileTool("Write", {
    required: { Content: "string" },
    optional: { Overwrite: "boolean" },
    input: ({ Content }) => ({ content: Content }),
  }),
  // One agy call replaces every occurrence of `Target`.
  edit_file: fileTool("Edit", {
    required: { Target: "string", Replacement: "string" },
    input: ({ Target, Replacement }) => ({
      old_string: Target,
      new_string: Replacement,
      replace_all: true,
    }),
  }),
  search_web: {
    required: { query: "text" },
    claude: ({ query }) => ({ tool: "WebSearch", input: { query } }),
  },
  invoke_subagent: {
    required: { Prompt: "string", Role: "string", TypeName: "text" },
    claude: ({ Prompt, Role, TypeName }) => ({
      tool: "Agent",
      input: { subagent_type: TypeName, description: Role, prompt: Prompt },
    }),
  },
  call_mcp_tool: {
    required: { ServerName: "text", ToolName: "text" },
    optional: { Arguments: "object" },
    claude: ({ ServerName, ToolName, Arguments }) =>
      ServerName === BUS
        ? agentbus(ToolName as string, (Arguments ?? {}) as Args)
        : { deny: `MCP server '${ServerName}' is not allowed` },
  },
};

/** The argument that tells one call of a tool from another, by agy tool name. */
const KEYS: Record<string, string[]> = {
  run_command: ["CommandLine"],
  read_file: ["Path"],
  write_file: ["Path"],
  edit_file: ["Path"],
  search_web: ["query"],
  invoke_subagent: ["TypeName"],
  call_mcp_tool: ["ServerName", "ToolName"],
};

/**
 * The command, path, `server/tool` or subagent type of a call, as sent; empty
 * when the tool has none. The runner matches stream steps, which carry no call
 * id, against the hook's calls on the tool name and this.
 */
export function keyArgument(name: string, args: Args): string {
  if (!Object.hasOwn(KEYS, name)) return "";
  const values = (KEYS[name] as string[]).map((k) => args[k]);
  return values.every((v) => typeof v === "string") ? values.join("/") : "";
}

/** True when `dir` exists and is `root` or under it, symlinks followed. */
function inside(dir: string, root: string): boolean {
  // `resolve` drops `link/..` as text, the disk does not: only a path with
  // no `.` or `..` to drop means the same folder to both.
  if (!isAbsolute(dir) || resolve(dir) !== dir || !existsSync(dir)) {
    return false;
  }
  const rel = relative(realpathSync(root), realpathSync(dir));
  return rel !== ".." && !rel.startsWith("../");
}

/**
 * True when the disk would follow a symlink on the way to `path` (absolute,
 * as sent). The rules match the path as text, so only a path without one is
 * the file it names. The folders leading down to `workdir` may be links.
 */
function throughLink(path: string, workdir: string): boolean {
  const isLink = (p: string) =>
    lstatSync(p, { throwIfNoEntry: false })?.isSymbolicLink() ?? false;
  let at = "/";
  for (const part of path.split("/")) {
    if (part === "" || part === ".") continue;
    // `link/..` is the parent of the link's target, not the folder named.
    if (part === "..") {
      if (isLink(at)) return true;
      at = dirname(at);
      continue;
    }
    at = join(at, part);
    if (at !== workdir && !workdir.startsWith(`${at}/`) && isLink(at)) {
      return true;
    }
  }
  return false;
}

/**
 * Maps one agy call. `cwd` is the hook's working directory: a command must run
 * inside `workdir`, and a relative path is only meaningful from inside it.
 */
export function mapAgyCall(
  name: string,
  args: Args,
  { cwd, workdir }: { cwd: unknown; workdir: string },
): MappedCall {
  const cwdInside = typeof cwd === "string" && inside(cwd, workdir);
  // `toolSummary` is agy's own note on the call; it changes nothing.
  const { toolSummary: _, ...rest } = args;
  if (name.startsWith(BUS_PREFIX)) {
    return agentbus(name.slice(BUS_PREFIX.length), rest);
  }
  if (!Object.hasOwn(TOOLS, name)) {
    return { deny: `tool '${name}' is not allowed` };
  }
  const tool = TOOLS[name] as Tool;
  const kinds = { ...tool.required, ...tool.optional };
  const unknown = Object.keys(rest).find((k) => !Object.hasOwn(kinds, k));
  if (unknown !== undefined) {
    return { deny: `unknown argument '${unknown}' of ${name}` };
  }
  for (const [key, kind] of Object.entries(kinds)) {
    if (!Object.hasOwn(rest, key) && !Object.hasOwn(tool.required, key)) {
      continue;
    }
    const [ok, words] = KINDS[kind];
    if (!ok(rest[key])) {
      return { deny: `argument '${key}' of ${name} must be ${words}` };
    }
  }
  if (name === "run_command" && !cwdInside) {
    return { deny: "the command's working directory is outside the worktree" };
  }
  let path = "";
  if (Object.hasOwn(kinds, "Path")) {
    path = rest.Path as string;
    // `~` and `file://` mean somewhere else to a tool than to a path check, and
    // the gate trims surrounding spaces where this tool may not.
    if (
      path !== path.trim() ||
      path.startsWith("~") ||
      /^[a-z][a-z0-9+.-]*:|\0/i.test(path)
    ) {
      return { deny: `argument 'Path' of ${name} is not a plain path` };
    }
    if (!isAbsolute(path)) {
      if (!cwdInside) {
        return {
          deny: `relative 'Path' of ${name} from outside the worktree`,
        };
      }
      path = `${cwd}/${path}`;
    }
    if (throughLink(path, resolve(workdir))) {
      return {
        deny: `'Path' of ${name} goes through a symlink; name the real path`,
      };
    }
    path = resolve(path);
  }
  return tool.claude(rest, path);
}

// POST /gate/antigravity: agy's PreToolUse hook, mapped to Claude Code's tool
// names and decided by the same rules as POST /gate. Anything unknown,
// malformed or failing is a deny. agy says "auto_approve" for allow.
import {
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";
import type { Hono } from "hono";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { mapAgyCall } from "../src/adapters/antigravity/tool-map.ts";
import { FsAgent as Agent } from "../src/adapters/definitions/agents.ts";
import { createApp } from "../src/adapters/http/app.ts";
import { EventBus } from "../src/adapters/memory/event-bus.ts";
import { SqliteStore } from "../src/adapters/sqlite/sqlite-store.ts";
import { systemIds } from "../src/adapters/system/ids.ts";
import { type OpenTurn, TurnRegistry } from "../src/core/app/turns.ts";
import { systemClock } from "./clock.ts";
import { prolog } from "./prolog.ts";

const PAGE_TOKEN = "page-token";
const PORT = 7777;
const BASE = `http://127.0.0.1:${PORT}`;
const URL_AGY = `${BASE}/gate/antigravity`;
const FIELDS =
  "workspace: repo\nbash: [ls, git status]\nweb: true\ncan_message: [planner]";

type Args = Record<string, unknown>;
type Reply = { decision: string; reason: string };
/** The hook's ledger on the turn; typed here until OpenTurn has it. */
type Ledger = { hookCalls: { tool: string; key: string; decision: string }[] };

let root: string;
let wt: string;
let store: SqliteStore;
let turns: TurnRegistry;
let app: Hono;
let agy: OpenTurn;
let claude: OpenTurn;

beforeEach(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), "antigravity-gate-test-")));
  wt = join(root, "worktree");
  for (const dir of [wt, `${wt}-evil`, join(root, "outside")]) mkdirSync(dir);
  mkdirSync(join(wt, "sub"));
  symlinkSync(join(root, "outside"), join(wt, "link"));
  store = new SqliteStore(join(root, "agents.db"));
  const agentsDir = join(root, "agents");
  const define = (name: string, frontmatter: string) => {
    const dir = join(agentsDir, name);
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "agent.md"), `---\n${frontmatter}\n---\nCode.\n`);
    return dir;
  };
  define("planner", "route: claude-code");
  const agyDir = define(
    "agy",
    `runner: antigravity-cli\nmodel: gemini-3-pro\n${FIELDS}`,
  );
  const coderDir = define(
    "coder",
    `route: claude-code\n${FIELDS.replace("[planner]", "[planner, agy]")}`,
  );
  turns = new TurnRegistry(systemIds);
  app = createApp({
    ids: systemIds,
    clock: systemClock,
    store,
    agentsDir,
    token: PAGE_TOKEN,
    port: PORT,
    events: new EventBus(),
    turns,
    ...prolog(agentsDir),
  });
  const open = (to: string, dir: string) =>
    turns.open({
      agent: new Agent({ dir }),
      message: store.enqueue({
        thread: "t1",
        from: "planner",
        to,
        kind: "tell",
        body: "fix it",
        hops: 1,
      }),
      workdir: wt,
    });
  agy = open("agy", agyDir);
  claude = open("coder", coderDir);
});

afterEach(() => {
  vi.restoreAllMocks();
  store.close();
  rmSync(root, { recursive: true, force: true });
});

const post = (
  url: string,
  body: string,
  headers: Record<string, string> = { authorization: `Bearer ${agy.token}` },
) =>
  app.request(url, {
    method: "POST",
    headers: { ...headers, "content-type": "application/json" },
    body,
  });

/** agy's hook stdin. A `cwd` of null leaves it out. */
const stdin = (name: string, args: unknown, cwd: string | null = wt) =>
  JSON.stringify({
    toolCall: { id: "t1", name, args },
    conversationId: "c",
    rootConversationId: "c",
    ...(cwd !== null && { cwd }),
  });

const replyOf = async (res: Response) => {
  expect(res.status).toBe(200);
  return (await res.json()) as Reply;
};

const call = async (name: string, args: unknown, cwd?: string | null) =>
  replyOf(await post(URL_AGY, stdin(name, args, cwd)));

/** POST /gate with a turn's token: coder's unless another is given. */
const claudeCall = async (
  tool: string,
  input: Args,
  turn: OpenTurn = claude,
): Promise<Reply> => {
  const res = await post(
    `${BASE}/gate`,
    JSON.stringify({ tool_name: tool, tool_input: input, tool_use_id: "t1" }),
    { authorization: `Bearer ${turn.token}` },
  );
  const out = (
    (await res.json()) as { hookSpecificOutput: Record<string, string> }
  ).hookSpecificOutput;
  return {
    decision: out.permissionDecision as string,
    reason: out.permissionDecisionReason as string,
  };
};

/** A POST /gate reply as agy's hook expects it. */
const asAgy = ({ decision, reason }: Reply): Reply => ({
  decision: decision === "allow" ? "auto_approve" : decision,
  reason,
});

const audits = (agent = "agy") =>
  store
    .log()
    .flatMap((r) => (r.type === "audit" ? [r.entry] : []))
    .filter((e) => e.agent === agent);

const command = (CommandLine: unknown, more: Args = {}) => ({
  CommandLine,
  WaitMsBeforeAsync: 500,
  toolSummary: "run it",
  IsDaemon: false,
  BypassSandbox: false,
  NotificationTimeoutSeconds: 10,
  ...more,
});
const send = (to: string) => ({ to, body: "done" });
const mcp = (Arguments: Args, more: Args = {}) => ({
  ServerName: "bus_turn",
  ToolName: "send_message",
  Arguments,
  ...more,
});
const subagent = { Prompt: "look", Role: "scout", TypeName: "explore" };

/** agy's edit_file arguments, and the Claude Edit input they stand for. */
const edit = (Path: string, more: Args = {}) => ({
  Path,
  Target: "old",
  Replacement: "new",
  ...more,
});
const claudeEdit = (file_path: string) => ({
  file_path,
  old_string: "old",
  new_string: "new",
  replace_all: true,
});

type Parity = {
  name: string;
  decision: "allow" | "deny";
  agy: () => [string, Args];
  claude: () => [string, Args];
};

/** A file tool and its Claude twin on the same path. */
const file = (
  name: string,
  decision: Parity["decision"],
  tool: "read_file" | "write_file" | "edit_file",
  path: () => string,
  resolved: () => string = path,
): Parity => {
  const twin = { read_file: "Read", write_file: "Write", edit_file: "Edit" };
  const more =
    tool === "write_file" ? { Content: "x", Overwrite: true } : ({} as Args);
  return {
    name,
    decision,
    agy: () => [
      tool,
      tool === "edit_file"
        ? edit(path(), { toolSummary: "file" })
        : { Path: path(), ...more, toolSummary: "file" },
    ],
    claude: () => [
      twin[tool],
      tool === "edit_file"
        ? claudeEdit(resolved())
        : {
            file_path: resolved(),
            ...(tool === "write_file" && { content: "x" }),
          },
    ],
  };
};

const PARITY: Parity[] = [
  {
    name: "run_command allows an allowed command as Bash",
    decision: "allow",
    agy: () => ["run_command", command("git status")],
    claude: () => ["Bash", { command: "git status" }],
  },
  {
    name: "run_command denies a command Bash denies",
    decision: "deny",
    agy: () => ["run_command", command("git push")],
    claude: () => ["Bash", { command: "git push" }],
  },
  {
    name: "run_command denies a compound command",
    decision: "deny",
    agy: () => ["run_command", command("ls && git push")],
    claude: () => ["Bash", { command: "ls && git push" }],
  },
  file("read_file is Read", "allow", "read_file", () => join(wt, "a.ts")),
  file(
    "read_file resolves a relative path against cwd",
    "allow",
    "read_file",
    () => "a.ts",
    () => join(wt, "a.ts"),
  ),
  file("read_file denies the human's Claude notes", "deny", "read_file", () =>
    join(root, ".claude", "projects", "p", "memory", "MEMORY.md"),
  ),
  file("write_file is Write inside", "allow", "write_file", () =>
    join(wt, "a.ts"),
  ),
  file("write_file is denied outside", "deny", "write_file", () =>
    join(root, "outside", "a.ts"),
  ),
  file(
    "write_file denies a relative path that climbs out",
    "deny",
    "write_file",
    () => "../outside/a.ts",
    () => join(root, "outside", "a.ts"),
  ),
  file("edit_file is Edit inside", "allow", "edit_file", () =>
    join(wt, "a.ts"),
  ),
  file("edit_file is denied outside", "deny", "edit_file", () =>
    join(root, "outside", "a.ts"),
  ),
  {
    name: "read_file with line numbers is Read",
    decision: "allow",
    agy: () => [
      "read_file",
      { Path: join(wt, "a.ts"), StartLine: 1, EndLine: 20 },
    ],
    claude: () => ["Read", { file_path: join(wt, "a.ts") }],
  },
  {
    name: "search_web is WebSearch",
    decision: "allow",
    agy: () => ["search_web", { query: "x", toolSummary: "search" }],
    claude: () => ["WebSearch", { query: "x" }],
  },
  {
    name: "invoke_subagent is Agent, which is denied",
    decision: "deny",
    agy: () => ["invoke_subagent", subagent],
    claude: () => [
      "Agent",
      { subagent_type: "explore", description: "scout", prompt: "look" },
    ],
  },
  {
    name: "call_mcp_tool bus_turn is the agentbus tool",
    decision: "allow",
    agy: () => ["call_mcp_tool", mcp(send("planner"))],
    claude: () => ["mcp__agentbus__send_message", send("planner")],
  },
  {
    name: "mcp_bus_turn_send_message is the agentbus tool",
    decision: "allow",
    agy: () => ["mcp_bus_turn_send_message", send("planner")],
    claude: () => ["mcp__agentbus__send_message", send("planner")],
  },
];

type Denied = {
  name: string;
  tool: string;
  args: () => Args;
  /** Defaults to the worktree; null leaves it out. */
  cwd?: () => string | null;
  /** What the reason must name. */
  names?: string;
};

const run = (name: string, cwd: () => string | null): Denied => ({
  name: `run_command with ${name}`,
  tool: "run_command",
  args: () => command("git status"),
  cwd,
});

const bad = (
  name: string,
  tool: string,
  args: Args,
  names?: string,
): Denied => ({
  name,
  tool,
  args: () => args,
  ...(names !== undefined && { names }),
});

const DENIED: Denied[] = [
  bad(
    "a daemon command",
    "run_command",
    command("ls", { IsDaemon: true }),
    "IsDaemon",
  ),
  bad(
    "a command bypassing the sandbox",
    "run_command",
    command("ls", { BypassSandbox: true }),
    "BypassSandbox",
  ),
  bad(
    "a non-boolean IsDaemon",
    "run_command",
    command("ls", { IsDaemon: "false" }),
    "IsDaemon",
  ),
  bad(
    "a non-boolean BypassSandbox",
    "run_command",
    command("ls", { BypassSandbox: 0 }),
    "BypassSandbox",
  ),
  run("no cwd", () => null),
  run("a cwd outside the worktree", () => join(root, "outside")),
  run("a cwd climbing out with ..", () => `${wt}/..`),
  // On disk `link/..` is the parent of the link's target, not the worktree.
  run("a cwd climbing out through a link", () => `${wt}/link/..`),
  run("a sibling cwd sharing the prefix", () => `${wt}-evil`),
  run("a cwd symlinked outside", () => join(wt, "link")),
  {
    name: "a relative path from a cwd outside the worktree",
    tool: "read_file",
    args: () => ({ Path: "a.ts" }),
    cwd: () => join(root, "outside"),
  },
  bad("a path starting with ~", "read_file", { Path: "~/a.ts" }),
  bad("a file:// path", "read_file", { Path: "file:///etc/passwd" }),
  bad("a missing command", "run_command", {}, "CommandLine"),
  bad("a command of the wrong type", "run_command", command(1), "CommandLine"),
  bad(
    "an unknown run_command argument",
    "run_command",
    command("ls", { Env: "A=1" }),
    "Env",
  ),
  bad("a missing path", "read_file", {}, "Path"),
  bad("a path of the wrong type", "write_file", { Path: 1 }, "Path"),
  bad(
    "content of the wrong type",
    "write_file",
    { Path: "a", Content: 1, Overwrite: true },
    "Content",
  ),
  bad(
    "overwrite of the wrong type",
    "write_file",
    { Path: "a", Content: "x", Overwrite: "yes" },
    "Overwrite",
  ),
  bad(
    "an unknown read_file argument",
    "read_file",
    { Path: "a", Url: "x" },
    "Url",
  ),
  bad(
    "a read_file StartLine of the wrong type",
    "read_file",
    { Path: "a", StartLine: "1" },
    "'StartLine' of read_file must be",
  ),
  bad(
    "a read_file EndLine of the wrong type",
    "read_file",
    { Path: "a", EndLine: "2" },
    "'EndLine' of read_file must be",
  ),
  bad(
    "an edit_file without Target",
    "edit_file",
    { Path: "a", Replacement: "y" },
    "'Target' of edit_file must be",
  ),
  bad(
    "an edit_file without Replacement",
    "edit_file",
    { Path: "a", Target: "x" },
    "'Replacement' of edit_file must be",
  ),
  bad(
    "an edit_file Target of the wrong type",
    "edit_file",
    edit("a", { Target: 1 }),
    "'Target' of edit_file must be",
  ),
  bad(
    "an edit_file Replacement of the wrong type",
    "edit_file",
    edit("a", { Replacement: null }),
    "'Replacement' of edit_file must be",
  ),
  bad(
    "an unknown edit_file argument",
    "edit_file",
    edit("a", { ArtifactMetadata: {} }),
    "ArtifactMetadata",
  ),
  bad("a search_web without query", "search_web", {}, "query"),
  bad(
    "a search_web query of the wrong type",
    "search_web",
    { query: 1 },
    "'query' of search_web must be",
  ),
  bad(
    "an empty search_web query",
    "search_web",
    { query: "" },
    "'query' of search_web must be",
  ),
  bad(
    "an unknown search_web argument",
    "search_web",
    { query: "x", domain: "example.com" },
    "domain",
  ),
  bad(
    "an unknown invoke_subagent argument",
    "invoke_subagent",
    { ...subagent, Workspace: "/" },
    "Workspace",
  ),
  bad(
    "another MCP server",
    "call_mcp_tool",
    mcp(send("planner"), { ServerName: "evil" }),
    "evil",
  ),
  bad(
    "an MCP tool name with odd characters",
    "call_mcp_tool",
    mcp(send("planner"), { ToolName: "send_message x" }),
  ),
  bad(
    "an unknown call_mcp_tool argument",
    "call_mcp_tool",
    mcp(send("planner"), { Extra: 1 }),
    "Extra",
  ),
  ...[
    "send_message",
    "schedule",
    "define_subagent",
    "grep_search",
    "Read",
    "mcp__agentbus__send_message",
  ].map((tool) => bad(`the unmapped tool ${tool}`, tool, {})),
  // Names every JavaScript object has must not pass as a tool or an argument.
  bad("a tool named toString", "toString", {}),
  bad(
    "an argument named constructor",
    "read_file",
    { Path: "a", constructor: "x" },
    "constructor",
  ),
];

/** What agy may never touch: rule, path from the worktree, commands. */
const SECRETS: [rule: string, path: string, ...commands: string[]][] = [
  ["agy_secret_path/1", ".env", "ls .env", "ls .env*", "ls --file=.env"],
  ["agy_secret_path/1", ".env.local", "ls sub/.env.local"],
  ["agy_secret_path/1", ".gemini/settings.json", "ls ~/.gemini"],
  ["agy_config_path/1", ".agents/hooks.json", "ls .agents/hooks.json"],
  [
    "secret_path/1",
    "/tmp/agentbus-agy-x1/notes.json",
    "ls /tmp/agentbus-agy-x1",
  ],
];

const onPath = (tool: string, Path: string): Args =>
  tool === "edit_file"
    ? edit(Path)
    : { Path, ...(tool === "write_file" && { Content: "x" }) };
const FILE_TOOLS = ["read_file", "write_file", "edit_file"];

const SECRET_CALLS = SECRETS.flatMap(([rule, path, ...lines]) => [
  ...FILE_TOOLS.map((tool) => ({
    rule,
    tool,
    on: path,
    args: onPath(tool, path),
  })),
  ...lines.map((line) => ({
    rule,
    tool: "run_command",
    on: line,
    args: command(line) as Args,
  })),
]);

const notes = () =>
  join(root, ".claude", "projects", "p", "memory", "MEMORY.md");

describe("POST /gate/antigravity", () => {
  it.each(PARITY)("$name, like Claude", async (row) => {
    const twin = await claudeCall(...row.claude());
    expect(twin.decision).toBe(row.decision);
    expect(await call(...row.agy())).toEqual(asAgy(twin));
  });

  it("decides a send to an unlisted agent like Claude", async () => {
    const reply = await call("call_mcp_tool", mcp(send("stranger")));
    const twin = await claudeCall(
      "mcp__agentbus__send_message",
      send("stranger"),
    );
    expect(reply).toEqual(asAgy(twin));
  });

  it.each(DENIED)("denies and audits $name", async (row) => {
    const reply = await call(row.tool, row.args(), row.cwd?.());
    expect(reply.decision).toBe("deny");
    if (row.names) expect(reply.reason).toContain(row.names);
    expect(audits()).toEqual([
      expect.objectContaining({
        action: `tool:${row.tool}`,
        decision: "deny",
        rule: "antigravity_tool_map",
      }),
    ]);
  });

  it.each([
    ["not JSON", "{nope"],
    ["JSON null", "null"],
    ["no toolCall", JSON.stringify({ conversationId: "c" })],
    ["args that are not an object", stdin("run_command", "git status")],
    ["args that are an array", stdin("run_command", ["git status"])],
  ])("denies a body with %s", async (_, body) => {
    const reply = await replyOf(await post(URL_AGY, body));
    expect(reply.decision).toBe("deny");
  });

  it("turns an ask into a deny that says to end the turn", async () => {
    vi.spyOn(store, "threadTainted").mockReturnValue(true);
    const twin = await claudeCall("Bash", { command: "git status" });
    expect(twin.reason).toMatch(/end your turn/);
    const reply = await call("run_command", command("git status"));
    expect(reply.decision).toBe("deny");
    expect(reply.reason).toMatch(/end your turn/);
    // Each call opens its own request, so only the request id differs.
    const unnumbered = (s: string) => s.replace(/request [^)]+/, "request N");
    expect(unnumbered(reply.reason)).toBe(unnumbered(twin.reason));
  });

  it.each([
    ["a mapped call", "run_command", command("git status")],
    ["an unmapped one", "grep_search", {}],
  ])("denies and records %s when the gate fails", async (_, tool, args) => {
    vi.spyOn(store, "audit").mockImplementation(() => {
      throw new Error("disk full");
    });
    const reply = await call(tool, args);
    expect(reply).toEqual({
      decision: "deny",
      reason: "the gate failed: disk full",
    });
    expect((agy as OpenTurn & Ledger).hookCalls).toMatchObject([
      { tool, decision: "deny" },
    ]);
  });

  it("accepts only a live turn token, and audits nothing else", async () => {
    const body = stdin("run_command", command("git push"));
    const status = async (headers: Record<string, string>) =>
      (await post(URL_AGY, body, headers)).status;
    expect(await status({ authorization: `Bearer ${PAGE_TOKEN}` })).toBe(401);
    expect(await status({})).toBe(401);
    const { token } = agy;
    turns.close(token);
    expect(await status({ authorization: `Bearer ${token}` })).toBe(401);
    expect(audits()).toEqual([]);
    expect((agy as OpenTurn & Ledger).hookCalls).toEqual([]);
  });

  it("keeps the Host and Origin checks", async () => {
    const body = stdin("run_command", command("git status"));
    const auth = { authorization: `Bearer ${agy.token}` };
    const evil = `http://evil.example:${PORT}/gate/antigravity`;
    expect((await post(URL_AGY, body, auth)).status).toBe(200);
    expect((await post(evil, body, auth)).status).toBe(403);
    const origin = { ...auth, origin: "http://evil.example" };
    expect((await post(URL_AGY, body, origin)).status).toBe(403);
  });

  it.each(SECRET_CALLS)("denies $tool on $on by $rule", async (row) => {
    expect((await call(row.tool, row.args)).decision).toBe("deny");
    expect(audits()).toEqual([
      expect.objectContaining({ decision: "deny", rule: row.rule }),
    ]);
  });

  it.each(SECRETS)(
    "denies a read_file of some lines by %s on %s",
    async (rule, path) => {
      const args = { Path: path, StartLine: 1, EndLine: 2 };
      expect((await call("read_file", args)).decision).toBe("deny");
      expect(audits()).toEqual([
        expect.objectContaining({ decision: "deny", rule }),
      ]);
    },
  );

  it("audits an allowed edit_file as the Edit of that path", async () => {
    const path = join(wt, "a.ts");
    await claudeCall("Edit", claudeEdit(path));
    const [twin] = audits("coder");
    const reply = await call("edit_file", edit("a.ts"));
    expect(audits()).toEqual([
      expect.objectContaining({
        action: twin?.action,
        args: claudeEdit(path),
        decision: "allow",
        rule: twin?.rule,
      }),
    ]);
    expect(reply.decision).toBe("auto_approve");
  });

  it.each([
    ["read_file", () => ({ Path: notes() })],
    ["edit_file", () => edit(notes())],
    ["run_command", () => command(`ls ${notes()}`)],
  ])("denies %s on the human's Claude notes", async (tool, args) => {
    expect((await call(tool, args())).decision).toBe("deny");
  });

  it.each([
    ...[
      ".environment",
      "env.ts",
      "data/antigravity/a",
      "agentbus-agy/a",
    ].flatMap((path) =>
      ["read_file", "write_file"].map(
        (tool) => [tool, path, onPath(tool, path)] as const,
      ),
    ),
    ["run_command", "ls .github", command("ls .github")] as const,
  ])("allows %s on the near miss %s", async (tool, _, args) => {
    expect((await call(tool, args)).decision).toBe("auto_approve");
  });

  it.each<[string, string, string, string?]>([
    ["a link to .env", "read_file", "to-env"],
    ["a .env that links to an innocent file", "edit_file", "sub/.env"],
    ["a linked folder leading outside", "write_file", "link/a.ts"],
    ["link/.. leaving the worktree on disk", "read_file", "link/../a.ts"],
    ["a dangling link", "write_file", "dangling"],
    ["a cwd that is a link", "read_file", "a.ts", "sub-link"],
  ])("denies a path through %s", async (_, tool, path, cwd) => {
    writeFileSync(join(wt, ".env"), "KEY=1");
    writeFileSync(join(wt, "a.ts"), "");
    symlinkSync(join(wt, ".env"), join(wt, "to-env"));
    symlinkSync(join(wt, "a.ts"), join(wt, "sub", ".env"));
    symlinkSync(join(root, "outside", "missing"), join(wt, "dangling"));
    symlinkSync(join(wt, "sub"), join(root, "sub-link"));
    const from = cwd ? join(root, cwd) : wt;
    const reply = await call(tool, onPath(tool, path), from);
    expect(reply.decision).toBe("deny");
    expect(reply.reason).toContain("symlink");
    expect(audits()).toEqual([
      expect.objectContaining({ rule: "antigravity_tool_map" }),
    ]);
  });

  it("records every authenticated hook call on the turn, in order", async () => {
    await call("run_command", command("git status"));
    await call("run_command", command("git push"));
    await call("read_file", { Path: "sub/../a.ts" });
    await call("write_file", { Path: "b.ts", Content: "x", Overwrite: true });
    await call("edit_file", edit("~/c.ts"));
    await call("call_mcp_tool", mcp(send("planner")));
    await call("call_mcp_tool", mcp({}, { ServerName: "evil" }));
    await call("invoke_subagent", subagent);
    await call("grep_search", { Path: "a.ts" });
    await replyOf(await post(URL_AGY, stdin("run_command", "git status")));
    await replyOf(await post(URL_AGY, "{nope"));
    const entry = (tool: string, key: string, decision = "deny") => ({
      tool,
      key,
      decision,
    });
    expect((agy as OpenTurn & Ledger).hookCalls).toEqual([
      entry("run_command", "git status", "allow"),
      entry("run_command", "git push"),
      entry("read_file", "sub/../a.ts", "allow"),
      entry("write_file", "b.ts", "allow"),
      entry("edit_file", "~/c.ts"),
      entry("call_mcp_tool", "bus_turn/send_message", "allow"),
      entry("call_mcp_tool", "evil/send_message"),
      entry("invoke_subagent", "explore"),
      entry("grep_search", ""),
      entry("run_command", ""),
      entry("", ""),
    ]);
  });
});

describe("POST /gate and antigravity's rules", () => {
  it.each([
    ["Read", ".env", "allow", "read_only_tool/1"],
    ["Bash", "ls .agents", "allow", "bash_allowed/2"],
    ["Read", "data/antigravity/x", "allow", "read_only_tool/1"],
    ["Write", "data/antigravity/x", "allow", "edit_in_workspace/2"],
    ["Bash", "ls data/antigravity", "allow", "bash_allowed/2"],
  ])("decides coder's %s of %s: %s", async (tool, on, decision, rule) => {
    const input =
      tool === "Bash"
        ? { command: on }
        : { file_path: join(wt, on), content: "x" };
    expect((await claudeCall(tool, input)).decision).toBe(decision);
    expect(audits("coder")).toEqual([
      expect.objectContaining({ decision, rule }),
    ]);
  });

  it.each(["Grep", "Glob", "LS"])(
    "keeps agy's %s inside the worktree, not coder's",
    async (tool) => {
      const at = (path: string) => ({ path, pattern: "x" });
      const outside = at(join(root, "outside"));
      expect((await claudeCall(tool, outside, agy)).decision).toBe("deny");
      expect(audits().at(-1)).toMatchObject({ rule: "agy_search_root/1" });
      const inside = await claudeCall(tool, at(join(wt, "sub")), agy);
      expect(inside.decision).toBe("allow");
      expect((await claudeCall(tool, outside)).decision).toBe("allow");
    },
  );

  it("asks before a send to an antigravity agent in a tainted thread", async () => {
    vi.spyOn(store, "threadTainted").mockReturnValue(true);
    const client = new Client({ name: "test", version: "0" });
    await client.connect(
      new StreamableHTTPClientTransport(new URL(`${BASE}/mcp`), {
        requestInit: { headers: { authorization: `Bearer ${claude.token}` } },
        fetch: async (url, init) => app.request(String(url), init),
      }),
    );
    const result = await client.callTool({
      name: "send_message",
      arguments: send("agy"),
    });
    expect(audits("coder")).toEqual([
      expect.objectContaining({ decision: "ask", rule: "tainted_thread/1" }),
    ]);
    expect(JSON.stringify(result.content)).toMatch(/end your turn/);
  });
});

describe("/mcp of an antigravity turn", () => {
  const get = (turn: OpenTurn) =>
    app.request(`${BASE}/mcp`, {
      headers: {
        authorization: `Bearer ${turn.token}`,
        accept: "text/event-stream",
      },
    });

  it("answers GET with 405", async () => {
    const res = await get(agy);
    await res.body?.cancel();
    expect(res.status).toBe(405);
  });

  it("still streams on GET to another agent's turn", async () => {
    const res = await get(claude);
    await res.body?.cancel();
    expect(res.status).toBe(200);
  });

  it("still serves POST", async () => {
    const client = new Client({ name: "test", version: "0" });
    await client.connect(
      new StreamableHTTPClientTransport(new URL(`${BASE}/mcp`), {
        requestInit: { headers: { authorization: `Bearer ${agy.token}` } },
        fetch: async (url, init) => app.request(String(url), init),
      }),
    );
    const { tools } = await client.listTools();
    expect(tools.map((t) => t.name)).toContain("send_message");
    await client.close();
  });
});

describe("mapAgyCall", () => {
  const mapped = (name: string, args: Args) =>
    mapAgyCall(name, args, { cwd: wt, workdir: wt });

  it("maps edit_file to an Edit of every occurrence", () => {
    expect(mapped("edit_file", edit("a.ts"))).toEqual({
      tool: "Edit",
      input: claudeEdit(join(wt, "a.ts")),
    });
  });

  it("maps read_file with line numbers to Read of the path alone", () => {
    const args = { Path: "a.ts", StartLine: 1, EndLine: 2 };
    expect(mapped("read_file", args)).toEqual({
      tool: "Read",
      input: { file_path: join(wt, "a.ts") },
    });
  });

  it("maps search_web to WebSearch of its query", () => {
    expect(mapped("search_web", { query: "x" })).toEqual({
      tool: "WebSearch",
      input: { query: "x" },
    });
  });
});

describe("keyArgument", () => {
  it("returns the argument that identifies a call, or an empty string", async () => {
    const path = "../src/adapters/antigravity/tool-map.ts";
    const { keyArgument } = await import(path);
    expect(keyArgument("run_command", { CommandLine: "ls" })).toBe("ls");
    for (const tool of ["read_file", "write_file", "edit_file"]) {
      expect(keyArgument(tool, { Path: "./a" })).toBe("./a");
    }
    expect(keyArgument("call_mcp_tool", mcp({}))).toBe("bus_turn/send_message");
    expect(keyArgument("invoke_subagent", subagent)).toBe("explore");
    expect(keyArgument("search_web", { query: "x" })).toBe("x");
    expect(keyArgument("run_command", { CommandLine: 1 })).toBe("");
    expect(keyArgument("read_file", {})).toBe("");
  });
});

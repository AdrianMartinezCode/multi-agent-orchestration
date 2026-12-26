// agy's per-turn run files (one holds the turn token) sit in an
// `agentbus-agy-*` temp folder, which no agent reads, edits or names.
import {
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Hono } from "hono";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { FsAgent as Agent } from "../src/adapters/definitions/agents.ts";
import { createApp } from "../src/adapters/http/app.ts";
import { EventBus } from "../src/adapters/memory/event-bus.ts";
import { SqliteStore } from "../src/adapters/sqlite/sqlite-store.ts";
import { systemIds } from "../src/adapters/system/ids.ts";
import { TurnRegistry } from "../src/core/app/turns.ts";
import { systemClock } from "./clock.ts";
import { prolog } from "./prolog.ts";

const PORT = 7777;
const BASE = `http://127.0.0.1:${PORT}`;
const FIELDS = "workspace: repo\nbash: [ls, cat, grep]";
const RUN = "/tmp/agentbus-agy-x1";

let root: string;
let wt: string;
let store: SqliteStore;
let turns: TurnRegistry;
let app: Hono;
let dirs: { coder: string; agy: string };

beforeEach(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), "agy-run-paths-test-")));
  wt = join(root, "worktree");
  mkdirSync(wt);
  store = new SqliteStore(join(root, "agents.db"));
  const agentsDir = join(root, "agents");
  const define = (name: string, frontmatter: string) => {
    const dir = join(agentsDir, name);
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "agent.md"), `---\n${frontmatter}\n---\nCode.\n`);
    return dir;
  };
  define("planner", "route: claude-code");
  dirs = {
    coder: define("coder", `route: claude-code\n${FIELDS}`),
    agy: define(
      "agy",
      `runner: antigravity-cli\nmodel: gemini-3-pro\n${FIELDS}`,
    ),
  };
  turns = new TurnRegistry(systemIds);
  app = createApp({
    ids: systemIds,
    clock: systemClock,
    store,
    agentsDir,
    token: "page-token",
    port: PORT,
    events: new EventBus(),
    turns,
    ...prolog(agentsDir),
  });
});

afterEach(() => {
  store.close();
  rmSync(root, { recursive: true, force: true });
});

const open = (to: keyof typeof dirs) =>
  turns.open({
    agent: new Agent({ dir: dirs[to] }),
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

const post = (url: string, token: string, body: unknown) =>
  app.request(url, {
    method: "POST",
    headers: {
      authorization: `Bearer ${token}`,
      "content-type": "application/json",
    },
    body: JSON.stringify(body),
  });

/** POST /gate: one of coder's Claude tools. */
const coder = async (tool: string, input: object) => {
  await post(`${BASE}/gate`, open("coder").token, {
    tool_name: tool,
    tool_input: input,
    tool_use_id: "t1",
  });
};

/** POST /gate/antigravity: one of agy's tools. */
const agy = async (name: string, args: object) => {
  await post(`${BASE}/gate/antigravity`, open("agy").token, {
    toolCall: { id: "t1", name, args },
    conversationId: "c",
    rootConversationId: "c",
    cwd: wt,
  });
};

const audits = (agent: string) =>
  store
    .log()
    .flatMap((r) => (r.type === "audit" ? [r.entry] : []))
    .filter((e) => e.agent === agent);

const decided = (decision: string, rule: string) => [
  expect.objectContaining({ decision, rule }),
];

describe("agy's run folders", () => {
  it.each([
    ["Read", { file_path: `${RUN}/.agents/mcp_config.json` }],
    ["Write", { file_path: `${RUN}/notes.json`, content: "x" }],
    ["Bash", { command: `cat ${RUN}/.agents/mcp_config.json` }],
    ["Bash", { command: "ls /tmp/agentbus-agy-*" }],
    ["Bash", { command: "grep -r Bearer /tmp --include=agentbus-agy-x" }],
  ])("are denied to coder's %s: %o", async (tool, input) => {
    await coder(tool, input);
    expect(audits("coder")).toEqual(decided("deny", "secret_path/1"));
  });

  it.each([
    ["read_file", { Path: `${RUN}/notes.json` }],
    ["write_file", { Path: `${RUN}/notes.json`, Content: "x" }],
    ["run_command", { CommandLine: `cat ${RUN}/notes.json` }],
    ["run_command", { CommandLine: "ls /tmp/agentbus-agy-x1" }],
  ])("are denied to agy's %s: %o", async (tool, args) => {
    await agy(
      tool,
      tool === "run_command" ? { ...args, WaitMsBeforeAsync: 500 } : args,
    );
    expect(audits("agy")).toEqual(decided("deny", "secret_path/1"));
  });

  it("leave coder's other globs allowed: ls */*", async () => {
    await coder("Bash", { command: "ls */*" });
    expect(audits("coder")).toEqual(decided("allow", "bash_allowed/2"));
  });

  // Braces are denied to every agent by a core rule (ADR 0190).
  it("leave coder's braces to the core rule: ls {src,test}/{a,b}", async () => {
    await coder("Bash", { command: "ls {src,test}/{a,b}" });
    expect(audits("coder")).toEqual(decided("deny", "shell_expansion/1"));
  });
});

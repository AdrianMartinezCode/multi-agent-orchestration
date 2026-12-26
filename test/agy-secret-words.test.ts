// biome-ignore-all lint/suspicious/noTemplateCurlyInString: shell syntax under test
// agy may not reach its secrets through shell spellings the literal path rules
// miss: braces, $'..' and $"..", a path glued to a short flag, and variables.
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
const FIELDS =
  "workspace: repo\nbash: [ls, git status, git diff, git grep, git commit, sh, sed]";

let root: string;
let wt: string;
let store: SqliteStore;
let turns: TurnRegistry;
let app: Hono;
let dirs: { coder: string; agy: string };

beforeEach(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), "agy-secret-words-test-")));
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

/** POST /gate/antigravity: agy's run_command. */
const agyBash = async (line: string) => {
  const res = await post(`${BASE}/gate/antigravity`, open("agy").token, {
    toolCall: {
      id: "t1",
      name: "run_command",
      args: { CommandLine: line, WaitMsBeforeAsync: 500 },
    },
    conversationId: "c",
    rootConversationId: "c",
    cwd: wt,
  });
  return ((await res.json()) as { decision: string }).decision;
};

const audits = (agent: string) =>
  store
    .log()
    .flatMap((r) => (r.type === "audit" ? [r.entry] : []))
    .filter((e) => e.agent === agent);

const decided = (decision: string, rule: string) => [
  expect.objectContaining({ decision, rule }),
];

describe("agy's secret words", () => {
  it.each([
    "ls ../../../.e{nv,x}",
    "ls ~/.gemin{i,x}/f",
    "ls $'.env'",
    'ls $".env"',
    "ls -f.env .",
    "ls -rf.env.local",
    "ls -f.gemini",
    "ls src/{a,b}",
  ])("denies agy: %s", async (line) => {
    expect(await agyBash(line)).toBe("deny");
    expect(audits("agy")).toEqual(decided("deny", "agy_secret_path/1"));
  });

  it.each([
    "ls '{a}'",
    'ls "x{y"',
    "ls \\{a",
    `ls "$'x"`,
    "ls -la",
    "ls -f.envoy",
  ])("still allows agy: %s", async (line) => {
    expect(await agyBash(line)).toBe("auto_approve");
    expect(audits("agy")).toEqual(decided("allow", "bash_allowed/2"));
  });

  // The core rule for every agent (ADR 0190), not agy's.
  it("leaves coder's braces to shell_expansion: ls src/{a,b}", async () => {
    const res = await post(`${BASE}/gate`, open("coder").token, {
      tool_name: "Bash",
      tool_input: { command: "ls src/{a,b}" },
      tool_use_id: "t1",
    });
    expect(await res.json()).toMatchObject({
      hookSpecificOutput: { permissionDecision: "deny" },
    });
    expect(audits("coder")).toEqual(decided("deny", "shell_expansion/1"));
  });

  it.each([
    "git diff --no-index /dev/null $Z.env",
    'git diff --no-index /dev/null "$Z.env"',
    'git diff --no-index /dev/null "${Z}.env"',
    "ls $Z",
    'ls "$Z"',
    "ls ${Z}",
    'ls "${Z}"',
    "ls $1",
    'ls "$1"',
    "ls $0",
    'ls "$0"',
    "ls $@",
    'ls "$@"',
    "ls $*",
    'ls "$*"',
    "ls $#",
    'ls "$#"',
    "ls $?",
    'ls "$?"',
    "ls $-",
    'ls "$-"',
    "ls $$",
    'ls "$$"',
    "ls $!",
    'ls "$!"',
    String.raw`ls "a\"$Z"`,
    String.raw`ls \\$Z`,
    String.raw`ls "\\$Z"`,
  ])("denies agy the expansion: %s", async (line) => {
    expect(await agyBash(line)).toBe("deny");
    expect(audits("agy")).toEqual(decided("deny", "agy_secret_path/1"));
  });

  it.each([
    "ls 'costs $5'",
    "ls '$Z.env'",
    String.raw`ls \$Z`,
    String.raw`ls "\$Z"`,
    "ls a$",
    'ls "a$"',
    "ls $/x",
  ])("still allows agy the literal dollar: %s", async (line) => {
    expect(await agyBash(line)).toBe("auto_approve");
    expect(audits("agy")).toEqual(decided("allow", "bash_allowed/2"));
  });

  it.each([
    "git grep --no-index -h . -- ':(top).env'",
    "git grep --no-index -h . -- ':(top).gemini'",
    "sh -c 'cat .env'",
    "sed -n 'r .env'",
    "sh -c 'cat .env.local'",
    "git commit -m 'never read .env here'",
  ])("denies agy a secret name inside a word: %s", async (line) => {
    expect(await agyBash(line)).toBe("deny");
    expect(audits("agy")).toEqual(decided("deny", "agy_secret_path/1"));
  });

  it.each(["ls config.env.ts", "ls src/env.ts", "ls .envoy", "ls .envrc"])(
    "still allows agy a name that only looks secret: %s",
    async (line) => {
      expect(await agyBash(line)).toBe("auto_approve");
      expect(audits("agy")).toEqual(decided("allow", "bash_allowed/2"));
    },
  );

  it("still allows agy process.env in a commit message", async () => {
    expect(await agyBash("git commit -m 'load process.env'")).toBe(
      "auto_approve",
    );
    expect(audits("agy")).toEqual(decided("allow", "bash_allowed/2"));
  });

  it("leaves coder's words alone: ls ':(top).env'", async () => {
    await post(`${BASE}/gate`, open("coder").token, {
      tool_name: "Bash",
      tool_input: { command: "ls ':(top).env'" },
      tool_use_id: "t1",
    });
    expect(audits("coder")).toEqual([
      expect.not.objectContaining({ rule: "agy_secret_path/1" }),
    ]);
  });

  it.each(["ls $Z.env", 'ls "$HOME"'])(
    "leaves coder's expansions to shell_expansion: %s",
    async (line) => {
      const res = await post(`${BASE}/gate`, open("coder").token, {
        tool_name: "Bash",
        tool_input: { command: line },
        tool_use_id: "t1",
      });
      expect(await res.json()).toMatchObject({
        hookSpecificOutput: { permissionDecision: "deny" },
      });
      expect(audits("coder")).toEqual(decided("deny", "shell_expansion/1"));
    },
  );
});

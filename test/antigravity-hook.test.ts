// agy's PreToolUse hook: the script that asks POST /gate/antigravity and the
// run files that point agy at it. The script fails closed: it always exits 0
// and prints one verdict, "auto_approve" only when the server said so.
import { spawn } from "node:child_process";
import {
  chmodSync,
  cpSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import {
  createServer,
  type IncomingHttpHeaders,
  type Server,
  type ServerResponse,
} from "node:http";
import type { AddressInfo } from "node:net";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

const HOOK = fileURLToPath(
  new URL("../src/adapters/antigravity/gate-hook.mjs", import.meta.url),
);
const TOKEN = "turn-token-123";
const STDIN = '{"toolCall":{"name":"run_command","args":{}},  "cwd":"/w é"}\n';

type RunFiles = { dir: string; command: string; hash: string };
type Module = {
  runFilesDir(dataDir: string, workdir: string): string;
  writeRunFiles(o: { dir: string; port: number; token: string }): RunFiles;
  hashRunFiles(dir: string): string | null;
  runFilesUnchanged(files: RunFiles): boolean;
  removeRunFiles(dir: string): void;
};
const load = async (): Promise<Module> => {
  const path = "../src/adapters/antigravity/run-files.ts";
  return await import(path);
};

let root: string;
let servers: Server[];

beforeEach(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), "antigravity-hook-test-")));
  servers = [];
});

afterEach(() => {
  for (const server of servers) {
    server.closeAllConnections();
    server.close();
  }
  rmSync(root, { recursive: true, force: true });
});

type Seen = {
  method?: string | undefined;
  url?: string | undefined;
  headers: IncomingHttpHeaders;
  body: string;
};

/** A local server that records each request and answers with `reply`. */
const serve = async (reply: (res: ServerResponse) => void) => {
  const seen: Seen[] = [];
  const server = createServer((req, res) => {
    let body = "";
    req.setEncoding("utf8");
    req.on("data", (chunk) => {
      body += chunk;
    });
    req.on("end", () => {
      const { method, url, headers } = req;
      seen.push({ method, url, headers, body });
      reply(res);
    });
  });
  servers.push(server);
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  const { port } = server.address() as AddressInfo;
  return { port, seen, server };
};

const answer =
  (body: string, status = 200) =>
  (res: ServerResponse) => {
    res.writeHead(status, { "content-type": "application/json" });
    res.end(body);
  };
const approve = answer('{"decision":"auto_approve"}');

type Run = { code: number | null; stdout: string; stderr: string };
type RunOptions = {
  token?: string | null;
  /** False leaves stdin open. */
  end?: boolean;
  killAfter?: number;
};

/** Async, so a server in this process can answer the child. */
const run = (
  file: string,
  args: string[],
  { token = TOKEN, end = true, killAfter = 4000 }: RunOptions = {},
) =>
  new Promise<Run>((done, fail) => {
    const child = spawn(file, args, {
      cwd: root,
      env: {
        PATH: process.env.PATH,
        ...(token !== null && { AGENT_TURN_TOKEN: token }),
      },
    });
    let stdout = "";
    let stderr = "";
    child.stdout.on("data", (chunk) => {
      stdout += chunk;
    });
    child.stderr.on("data", (chunk) => {
      stderr += chunk;
    });
    child.stdin.on("error", () => {});
    const timer = setTimeout(() => child.kill("SIGKILL"), killAfter);
    child.on("error", fail);
    child.on("close", (code) => {
      clearTimeout(timer);
      done({ code, stdout, stderr });
    });
    if (end) child.stdin.end(STDIN);
    else child.stdin.write(STDIN);
  });

const hook = (args: (string | number)[], options?: RunOptions) =>
  run(process.execPath, [HOOK, ...args.map(String)], options);

/** The one JSON object a run printed, after it exited 0. */
const verdict = ({ code, stdout, stderr }: Run): unknown => {
  expect(code, stderr).toBe(0);
  return JSON.parse(stdout);
};
const DENY = { decision: "deny", reason: expect.any(String) };

describe("gate-hook.mjs", () => {
  it("posts stdin unchanged with the turn token and passes the allow", async () => {
    const { port, seen } = await serve(
      answer('{"decision":"auto_approve","reason":"ok","extra":1}'),
    );
    expect(verdict(await hook([port]))).toEqual({ decision: "auto_approve" });
    expect(seen).toEqual([
      expect.objectContaining({
        method: "POST",
        url: "/gate/antigravity",
        headers: expect.objectContaining({
          authorization: `Bearer ${TOKEN}`,
        }),
        body: STDIN,
      }),
    ]);
  });

  it("passes on the server's deny and its reason", async () => {
    const { port } = await serve(
      answer('{"decision":"deny","reason":"not allowed here"}'),
    );
    expect(verdict(await hook([port]))).toEqual({
      decision: "deny",
      reason: "not allowed here",
    });
  });

  // A reason can quote a model's argument name; cut short it would fail open.
  it("prints a very long reason whole", async () => {
    const reason = "x".repeat(2_000_000);
    const { port } = await serve(
      answer(JSON.stringify({ decision: "deny", reason })),
    );
    expect(verdict(await hook([port]))).toEqual({ decision: "deny", reason });
  });

  it("denies when the server is down", async () => {
    const { port, server } = await serve(approve);
    await new Promise((done) => server.close(done));
    expect(verdict(await hook([port]))).toEqual(DENY);
  });

  it.each([500, 401])(
    "denies a %s, even one that says auto_approve",
    async (status) => {
      const { port } = await serve(
        answer('{"decision":"auto_approve"}', status),
      );
      expect(verdict(await hook([port]))).toEqual(DENY);
    },
  );

  it.each([
    ["bad JSON", "{nope"],
    ["the decision allow", '{"decision":"allow"}'],
    ["JSON null", "null"],
  ])("denies an answer of %s", async (_, body) => {
    const { port } = await serve(answer(body));
    expect(verdict(await hook([port]))).toEqual(DENY);
  });

  it.each([302, 307])(
    "does not follow a %s to a server that would approve",
    async (status) => {
      const other = await serve(approve);
      const location = `http://127.0.0.1:${other.port}/gate/antigravity`;
      const { port } = await serve((res) => {
        res.writeHead(status, { location });
        res.end();
      });
      expect(verdict(await hook([port]))).toEqual(DENY);
      expect(other.seen).toEqual([]);
    },
  );

  it.each<[string, (res: ServerResponse) => void]>([
    ["never answers", () => {}],
    [
      "never finishes its answer",
      (res) => {
        res.writeHead(200, { "content-type": "application/json" });
        res.write('{"decision":"auto_approve"}');
      },
    ],
  ])("denies at its deadline when the server %s", async (_, reply) => {
    const { port } = await serve(reply);
    expect(verdict(await hook([port, 300]))).toEqual(DENY);
  });

  it("denies at its deadline when stdin is never closed", async () => {
    const { port } = await serve(approve);
    expect(verdict(await hook([port, 300], { end: false }))).toEqual(DENY);
  });

  // Slow on purpose: the 20 s default is what stays under agy's 30 s timeout.
  it("gives up after 20 s by default, and no argument lengthens that", async () => {
    const { port } = await serve(() => {});
    const started = Date.now();
    const runs = await Promise.all(
      [[port], [port, 120_000]].map((args) =>
        hook(args, { killAfter: 27_000 }),
      ),
    );
    for (const result of runs) expect(verdict(result)).toEqual(DENY);
    expect(Date.now() - started).toBeGreaterThan(18_000);
  }, 30_000);

  it("denies without a token and never calls the server", async () => {
    const { port, seen } = await serve(approve);
    expect(verdict(await hook([port], { token: null }))).toEqual(DENY);
    expect(seen).toEqual([]);
  });

  it.each([
    ["no port", []],
    ["a port that is not a number", ["nope"]],
    ["a port out of range", ["70000"]],
  ])("denies with %s", async (_, args) => {
    expect(verdict(await hook(args))).toEqual(DENY);
  });
});

const PORT = 7777;
const write = async () => {
  const files = await load();
  const dir = join(root, "data", "antigravity", "w1");
  return {
    ...files,
    dir,
    written: files.writeRunFiles({ dir, port: PORT, token: TOKEN }),
    hooks: join(dir, ".agents", "hooks.json"),
    mcp: join(dir, ".agents", "mcp_config.json"),
  };
};
const json = (path: string) => JSON.parse(readFileSync(path, "utf8"));

describe("run files", () => {
  it("names a run's folder after the worktree, under the data folder", async () => {
    const { runFilesDir } = await load();
    expect(runFilesDir("/d", "/trees/w1")).toBe("/d/antigravity/w1");
    expect(runFilesDir("data", "/trees/w1")).toBe(
      resolve("data", "antigravity", "w1"),
    );
  });

  it("returns the folder, the hook's command and the files' hash", async () => {
    const { written, dir, hashRunFiles } = await write();
    expect(written).toEqual({
      dir,
      command: expect.stringContaining("gate-hook.mjs"),
      hash: expect.stringMatching(/./),
    });
    expect(hashRunFiles(dir)).toBe(written.hash);
  });

  it("writes hooks.json that runs the command before every tool", async () => {
    const { written, hooks } = await write();
    expect(json(hooks)).toEqual({
      "agentbus-gate": {
        PreToolUse: [
          {
            matcher: "*",
            hooks: [{ type: "command", command: written.command, timeout: 30 }],
          },
        ],
      },
    });
  });

  it("writes mcp_config.json with the turn's bus server", async () => {
    const { mcp } = await write();
    expect(json(mcp)).toEqual({
      mcpServers: {
        bus_turn: {
          serverUrl: `http://127.0.0.1:${PORT}/mcp`,
          headers: { Authorization: `Bearer ${TOKEN}` },
        },
      },
    });
  });

  it("writes two real files only the owner can read", async () => {
    const { dir, hooks, mcp } = await write();
    expect(readdirSync(join(dir, ".agents")).sort()).toEqual([
      "hooks.json",
      "mcp_config.json",
    ]);
    for (const path of [hooks, mcp]) {
      const stat = lstatSync(path);
      expect(stat.isFile()).toBe(true);
      expect(stat.mode & 0o777).toBe(0o600);
    }
  });

  it("puts the token in mcp_config.json alone", async () => {
    const { written, hooks } = await write();
    expect(written.command).not.toContain(TOKEN);
    expect(readFileSync(hooks, "utf8")).not.toContain(TOKEN);
  });

  it("replaces an old folder, without writing through its links", async () => {
    const { writeRunFiles } = await load();
    const dir = join(root, "w1");
    const target = join(root, "target");
    mkdirSync(join(dir, ".agents"), { recursive: true });
    writeFileSync(target, "keep");
    writeFileSync(join(dir, "stale"), "");
    writeFileSync(join(dir, ".agents", "stale"), "");
    symlinkSync(target, join(dir, ".agents", "hooks.json"));
    writeFileSync(join(dir, ".agents", "mcp_config.json"), "{}");
    chmodSync(join(dir, ".agents", "mcp_config.json"), 0o644);
    writeRunFiles({ dir, port: PORT, token: TOKEN });
    expect(readFileSync(target, "utf8")).toBe("keep");
    expect(readdirSync(dir)).toEqual([".agents"]);
    expect(readdirSync(join(dir, ".agents")).sort()).toEqual([
      "hooks.json",
      "mcp_config.json",
    ]);
    for (const name of ["hooks.json", "mcp_config.json"]) {
      const stat = lstatSync(join(dir, ".agents", name));
      expect(stat.isFile()).toBe(true);
      expect(stat.mode & 0o777).toBe(0o600);
    }
  });

  it("reports untouched files as unchanged", async () => {
    const { written, runFilesUnchanged } = await write();
    expect(runFilesUnchanged(written)).toBe(true);
  });

  it.each(["hooks.json", "mcp_config.json"])(
    "reports an edit of %s as a change",
    async (name) => {
      const { written, dir, hashRunFiles, runFilesUnchanged } = await write();
      writeFileSync(join(dir, ".agents", name), "{}");
      expect(hashRunFiles(dir)).not.toBe(written.hash);
      expect(runFilesUnchanged(written)).toBe(false);
    },
  );

  /** The file at `path` becomes a link to a copy of itself. */
  const relink = (path: string) => {
    const copy = join(root, "copy");
    cpSync(path, copy, { recursive: true });
    rmSync(path, { recursive: true });
    symlinkSync(copy, path);
  };

  it.each<[string, (agents: string) => void]>([
    ["a removed hooks.json", (a) => rmSync(join(a, "hooks.json"))],
    ["a removed mcp_config.json", (a) => rmSync(join(a, "mcp_config.json"))],
    ["an extra file", (a) => writeFileSync(join(a, "rules.md"), "")],
    ["an extra folder", (a) => mkdirSync(join(a, "skills"))],
    ["hooks.json as a link", (a) => relink(join(a, "hooks.json"))],
    ["mcp_config.json as a link", (a) => relink(join(a, "mcp_config.json"))],
    [".agents as a link", (a) => relink(a)],
    ["no folder at all", (a) => rmSync(a, { recursive: true })],
  ])("has no hash, and reports a change, with %s", async (_, tamper) => {
    const { written, dir, hashRunFiles, runFilesUnchanged } = await write();
    tamper(join(dir, ".agents"));
    expect(hashRunFiles(dir)).toBeNull();
    expect(runFilesUnchanged(written)).toBe(false);
  });

  it("removes the folder, also when it is already gone", async () => {
    const { dir, removeRunFiles } = await write();
    removeRunFiles(dir);
    expect(lstatSync(dir, { throwIfNoEntry: false })).toBeUndefined();
    expect(() => removeRunFiles(dir)).not.toThrow();
  });
});

describe("the hook's command", () => {
  const commandFor = async (port: number) => {
    const { writeRunFiles } = await load();
    const dir = join(root, "w1");
    return writeRunFiles({ dir, port, token: TOKEN }).command;
  };

  it("asks the server on its port and passes the allow", async () => {
    const { port, seen } = await serve(approve);
    const command = await commandFor(port);
    expect(verdict(await run("sh", ["-c", command]))).toEqual({
      decision: "auto_approve",
    });
    expect(seen).toEqual([
      expect.objectContaining({
        url: "/gate/antigravity",
        headers: expect.objectContaining({
          authorization: `Bearer ${TOKEN}`,
        }),
        body: STDIN,
      }),
    ]);
  });

  it("denies, still exiting 0, when the script cannot run", async () => {
    const { port } = await serve(approve);
    const command = await commandFor(port);
    expect(command).toContain("gate-hook.mjs");
    const broken = command.replaceAll("gate-hook.mjs", "no-such-hook.mjs");
    expect(verdict(await run("sh", ["-c", broken]))).toEqual(DENY);
  });
});

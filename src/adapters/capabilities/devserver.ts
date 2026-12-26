// The `devserver` capability (ADR 0106): start a command the agent's
// `agent.md` declares, such as `pnpm sandbox:ui {port}`, in the agent's
// working directory on a free local port, wait until it answers, and hand
// back its URL for the browser. Every server stops when the turn ends, since
// the MCP server that owns them is stopped with the turn.
//
// This one file is both the capability definition and, run as a script with
// its options as JSON, the MCP server itself (`main` at the bottom).
import { type ChildProcess, spawn } from "node:child_process";
import { existsSync, readFileSync, rmSync } from "node:fs";
import { createRequire } from "node:module";
import { createServer } from "node:net";
import { isAbsolute, resolve } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import type { Capability, OptionProblem } from "../../ports/capabilities.ts";

export type DevCommand = {
  /** The program and its arguments, split on spaces; `{port}` is replaced. No shell. */
  run: string;
  /** A file, relative to the working directory, the server writes its URL to; `{port}` is replaced. */
  urlFile?: string;
};

export type DevserverOptions = {
  commands: Record<string, DevCommand>;
  /** Seconds a server has to answer after it starts. */
  timeout: number;
};

const OPTION_KEYS = ["commands", "timeout"];
const COMMAND_KEYS = ["run", "url_file"];
const COMMAND_NAME = /^[a-z][a-z0-9_-]*$/;
/** Characters a shell would read: the command runs without one, so they are refused. */
const SHELL_CHARS = /[|&;<>$`"'\\*?(){}[\]~]/;
const DEFAULT_TIMEOUT = 180;
const MAX_TIMEOUT = 900;

function parseCommand(
  name: string,
  raw: unknown,
  fail: OptionProblem,
): DevCommand {
  const entry =
    typeof raw === "string"
      ? { run: raw }
      : typeof raw === "object" && raw !== null && !Array.isArray(raw)
        ? (raw as Record<string, unknown>)
        : fail(`command '${name}' must be a string or { run, url_file }`);
  const unknown = Object.keys(entry).find((k) => !COMMAND_KEYS.includes(k));
  if (unknown) {
    return fail(
      `command '${name}': unknown key '${unknown}' (one of ${COMMAND_KEYS.join(", ")})`,
    );
  }
  const run = entry.run;
  if (typeof run !== "string" || run.trim() === "") {
    return fail(`command '${name}' needs 'run'`);
  }
  // `{port}` is ours; any other shell-looking character means the author
  // expects a shell, which this command does not get.
  if (SHELL_CHARS.test(run.replaceAll("{port}", ""))) {
    return fail(
      `command '${name}' runs without a shell: no quotes, pipes, redirects, globs or variables`,
    );
  }
  const command: DevCommand = { run: run.trim() };
  if (entry.url_file !== undefined && entry.url_file !== null) {
    const file = entry.url_file;
    if (
      typeof file !== "string" ||
      file.trim() === "" ||
      isAbsolute(file) ||
      file.split(/[/\\]/).includes("..")
    ) {
      return fail(
        `command '${name}': 'url_file' must be a path inside the working directory`,
      );
    }
    command.urlFile = file.trim();
  }
  return command;
}

function parseOptions(raw: unknown, fail: OptionProblem): DevserverOptions {
  if (typeof raw !== "object" || raw === null || Array.isArray(raw)) {
    return fail("needs options: { commands: { <name>: <command> } }");
  }
  const o = raw as Record<string, unknown>;
  const unknown = Object.keys(o).find((k) => !OPTION_KEYS.includes(k));
  if (unknown) {
    return fail(
      `unknown option '${unknown}' (one of ${OPTION_KEYS.join(", ")})`,
    );
  }
  const commands = o.commands;
  if (
    typeof commands !== "object" ||
    commands === null ||
    Array.isArray(commands) ||
    Object.keys(commands).length === 0
  ) {
    return fail("'commands' must map names to commands");
  }
  const parsed: Record<string, DevCommand> = {};
  for (const [name, value] of Object.entries(commands)) {
    if (!COMMAND_NAME.test(name)) {
      return fail(`command name '${name}' must match ${COMMAND_NAME.source}`);
    }
    parsed[name] = parseCommand(name, value, fail);
  }
  let timeout = DEFAULT_TIMEOUT;
  if (o.timeout !== undefined && o.timeout !== null) {
    if (
      typeof o.timeout !== "number" ||
      !Number.isInteger(o.timeout) ||
      o.timeout < 1 ||
      o.timeout > MAX_TIMEOUT
    ) {
      return fail(`'timeout' must be whole seconds from 1 to ${MAX_TIMEOUT}`);
    }
    timeout = o.timeout;
  }
  return { commands: parsed, timeout };
}

/** How `tsx` is loaded, so this file runs with the server's own Node. */
function tsxLoader(): string {
  const require = createRequire(import.meta.url);
  return pathToFileURL(require.resolve("tsx")).href;
}

const THIS_FILE = fileURLToPath(import.meta.url);

export const devserver: Capability<DevserverOptions> = {
  name: "devserver",
  description:
    "Start a dev server the agent declares (a command with {port}) in its working directory on a free local port, wait until it answers and return its URL; stopped when the turn ends.",
  parseOptions,
  server(options) {
    // No `cwd`: the server inherits the turn's, the agent's worktree for
    // Claude agents, and starts its commands there.
    return {
      command: process.execPath,
      args: ["--import", tsxLoader(), THIS_FILE, JSON.stringify(options)],
    };
  },
  prompt(options) {
    const names = Object.entries(options.commands)
      .map(([name, c]) => `\`${name}\` (\`${c.run}\`)`)
      .join(", ");
    return [
      `You can start dev servers (tools mcp__devserver__*): ${names}.`,
      "devserver_start(name) runs the command in your working directory on a free port on this machine, waits until it answers and returns its URL; open that URL with your browser. If it is still starting (a build can take a while), call devserver_start again to keep waiting.",
      "The command runs on your working directory as it is now: install dependencies first if it needs them, and after you switch branch, devserver_stop and devserver_start again. devserver_logs(name) shows its recent output, to see why it failed.",
      "Every server stops when your turn ends, so start it in the turn that uses it.",
    ].join("\n");
  },
  denied: [],
  // Runs a program on this machine.
  risky: ["devserver_start"],
  target(_tool, input) {
    return typeof input.name === "string" ? input.name : undefined;
  },
};

// --- the MCP server -------------------------------------------------------

/** Lines of output kept per server. */
const LOG_LINES = 400;
/** Longest wait inside one call, under MCP clients' 60 s request timeout. */
const CALL_WAIT_MS = 45_000;
const POLL_MS = 250;

/** Ports never handed out: the server (7777) and the human's sandbox (7799). */
export const RESERVED_PORTS: ReadonlySet<number> = new Set([7777, 7799]);

/** A port the OS says is free on 127.0.0.1 right now. */
function osPort(): Promise<number> {
  return new Promise((done, failed) => {
    const probe = createServer();
    probe.unref();
    probe.on("error", failed);
    probe.listen(0, "127.0.0.1", () => {
      const address = probe.address();
      const port = typeof address === "object" && address ? address.port : 0;
      probe.close(() => done(port));
    });
  });
}

/** A free TCP port on 127.0.0.1, as the OS picks it, never a reserved one. */
export async function freePort(
  pick: () => Promise<number> = osPort,
): Promise<number> {
  for (let i = 0; i < 20; i++) {
    const port = await pick();
    if (port >= 1024 && !RESERVED_PORTS.has(port)) return port;
  }
  throw new Error("no free port outside the reserved ones");
}

/** The base URL of a server answering HTTP on `port`, or null. */
async function answering(port: number): Promise<string | null> {
  for (const [host, url] of [
    ["127.0.0.1", `http://127.0.0.1:${port}/`],
    ["[::1]", `http://localhost:${port}/`],
  ] as const) {
    try {
      await fetch(`http://${host}:${port}/`, {
        redirect: "manual",
        signal: AbortSignal.timeout(1_000),
      });
      return url;
    } catch {
      // not yet, or not on this address
    }
  }
  return null;
}

type Running = {
  child: ChildProcess;
  port: number;
  startedAt: number;
  logs: string[];
  /** Set once it answers. */
  url?: string;
  /** Set once it exits. */
  exit?: string;
};

export type StartResult =
  | { state: "ready"; url: string; port: number; already: boolean }
  | { state: "starting"; port: number; seconds: number };

/** The servers of one turn, by command name. */
export class Devservers {
  private readonly running = new Map<string, Running>();

  constructor(
    private readonly options: DevserverOptions,
    private readonly cwd: string,
    private readonly callWaitMs = CALL_WAIT_MS,
    private readonly pickPort: () => Promise<number> = freePort,
  ) {}

  private command(name: string): DevCommand {
    const command = this.options.commands[name];
    if (!command) {
      throw new Error(
        `no command '${name}' (one of ${Object.keys(this.options.commands).join(", ")})`,
      );
    }
    return command;
  }

  private urlFile(command: DevCommand, port: number): string | undefined {
    return command.urlFile
      ? resolve(this.cwd, command.urlFile.replaceAll("{port}", String(port)))
      : undefined;
  }

  /** Starts `name` if it is not running and waits, up to one call's wait, until it answers. */
  async start(name: string): Promise<StartResult> {
    const command = this.command(name);
    let server = this.running.get(name);
    if (server?.url && !server.exit) {
      return {
        state: "ready",
        url: server.url,
        port: server.port,
        already: true,
      };
    }
    if (!server || server.exit) {
      server = await this.spawn(name, command);
    }
    return this.wait(name, command, server);
  }

  private async spawn(name: string, command: DevCommand): Promise<Running> {
    // With no package.json here, npm climbs to a parent folder's and runs
    // that one's script: an agent's worktree may sit inside another project.
    if (
      command.run.split(/\s+/)[0] === "npm" &&
      !existsSync(resolve(this.cwd, "package.json"))
    ) {
      throw new Error(
        `'${name}' runs npm, and there is no package.json in ${this.cwd}`,
      );
    }
    const port = await this.pickPort();
    const urlFile = this.urlFile(command, port);
    // A file left from an earlier run must not pass for this one's URL.
    if (urlFile) rmSync(urlFile, { force: true });
    const [program, ...args] = command.run
      .split(/\s+/)
      .map((part) => part.replaceAll("{port}", String(port)));
    const child = spawn(program as string, args, {
      cwd: this.cwd,
      env: { ...process.env, PORT: String(port) },
      stdio: ["ignore", "pipe", "pipe"],
      // Its own process group, so stopping it stops what it starts.
      detached: true,
    });
    const server: Running = { child, port, startedAt: Date.now(), logs: [] };
    const keep = (chunk: Buffer) => {
      for (const line of chunk.toString().split(/\r?\n/)) {
        if (line === "") continue;
        server.logs.push(line.length > 500 ? `${line.slice(0, 500)}…` : line);
      }
      if (server.logs.length > LOG_LINES) {
        server.logs.splice(0, server.logs.length - LOG_LINES);
      }
    };
    child.stdout?.on("data", keep);
    child.stderr?.on("data", keep);
    child.on("error", (err) => {
      server.exit = err.message;
    });
    child.on("exit", (code, signal) => {
      server.exit = signal ? `stopped by ${signal}` : `exited with ${code}`;
    });
    this.running.set(name, server);
    return server;
  }

  private async wait(
    name: string,
    command: DevCommand,
    server: Running,
  ): Promise<StartResult> {
    const deadline = server.startedAt + this.options.timeout * 1_000;
    const callEnd = Date.now() + this.callWaitMs;
    const urlFile = this.urlFile(command, server.port);
    while (true) {
      if (server.exit) {
        this.running.delete(name);
        // The port is free when picked but not held: another process may
        // take it before the command binds it.
        const taken = server.logs.some((l) => l.includes("EADDRINUSE"))
          ? ` Port ${server.port} was taken by another process before it started; call devserver_start("${name}") again for a new port.`
          : "";
        throw new Error(
          `'${name}' ${server.exit} before it answered.${taken} Last output:\n${this.tail(server, 30)}`,
        );
      }
      const base = await answering(server.port);
      const written =
        urlFile && existsSync(urlFile)
          ? readFileSync(urlFile, "utf8").trim().split(/\r?\n/)[0]
          : undefined;
      if (base && (!urlFile || written)) {
        server.url = written || base;
        return {
          state: "ready",
          url: server.url,
          port: server.port,
          already: false,
        };
      }
      const now = Date.now();
      if (now >= deadline) {
        this.stop(name);
        throw new Error(
          `'${name}' did not answer on port ${server.port} within ${this.options.timeout} s; stopped. Last output:\n${this.tail(server, 30)}`,
        );
      }
      if (now >= callEnd) {
        return {
          state: "starting",
          port: server.port,
          seconds: Math.round((now - server.startedAt) / 1_000),
        };
      }
      await new Promise((r) => setTimeout(r, POLL_MS));
    }
  }

  /** Stops `name`'s process group; false when it was not running. */
  stop(name: string): boolean {
    this.command(name);
    const server = this.running.get(name);
    this.running.delete(name);
    if (!server || server.exit) return false;
    killGroup(server.child, "SIGTERM");
    const hard = setTimeout(() => killGroup(server.child, "SIGKILL"), 5_000);
    hard.unref();
    server.child.once("exit", () => clearTimeout(hard));
    return true;
  }

  /** The last `lines` lines `name` printed. */
  logs(name: string, lines = 100): string {
    this.command(name);
    const server = this.running.get(name);
    if (!server) return `'${name}' is not running.`;
    const state = server.exit
      ? server.exit
      : server.url
        ? `running at ${server.url}`
        : "starting";
    return `'${name}' on port ${server.port}, ${state}.\n${this.tail(server, lines) || "(no output)"}`;
  }

  /** Stops everything at once, for the end of the turn. */
  stopAll(): void {
    for (const server of this.running.values()) {
      if (!server.exit) killGroup(server.child, "SIGTERM");
    }
    this.running.clear();
  }

  private tail(server: Running, lines: number): string {
    return server.logs
      .slice(-Math.max(1, Math.min(lines, LOG_LINES)))
      .join("\n");
  }
}

function killGroup(child: ChildProcess, signal: NodeJS.Signals): void {
  if (child.pid === undefined) return;
  try {
    process.kill(-child.pid, signal);
  } catch {
    // already gone
  }
}

/** Runs the MCP server over stdio; `argv[2]` is the parsed options as JSON. */
async function main(): Promise<void> {
  const { Server } = await import("@modelcontextprotocol/sdk/server/index.js");
  const { StdioServerTransport } = await import(
    "@modelcontextprotocol/sdk/server/stdio.js"
  );
  const { CallToolRequestSchema, ListToolsRequestSchema } = await import(
    "@modelcontextprotocol/sdk/types.js"
  );
  const options = JSON.parse(process.argv[2] ?? "{}") as DevserverOptions;
  const servers = new Devservers(options, process.cwd());
  const names = Object.keys(options.commands);
  const nameInput = {
    type: "object",
    properties: { name: { type: "string", enum: names } },
    required: ["name"],
  };

  const mcp = new Server(
    { name: "devserver", version: "1.0.0" },
    { capabilities: { tools: {} } },
  );
  mcp.setRequestHandler(ListToolsRequestSchema, async () => ({
    tools: [
      {
        name: "devserver_start",
        description: `Start a dev server (${names.join(", ")}) in your working directory on a free local port, wait until it answers, and return its URL. Call again while it reports it is still starting.`,
        inputSchema: nameInput,
      },
      {
        name: "devserver_stop",
        description: "Stop a dev server you started.",
        inputSchema: nameInput,
      },
      {
        name: "devserver_logs",
        description: "The recent output of a dev server (stdout and stderr).",
        inputSchema: {
          type: "object",
          properties: {
            name: { type: "string", enum: names },
            lines: {
              type: "number",
              description: "How many lines (default 100).",
            },
          },
          required: ["name"],
        },
      },
    ],
  }));
  mcp.setRequestHandler(CallToolRequestSchema, async (request) => {
    const args = (request.params.arguments ?? {}) as Record<string, unknown>;
    const name = String(args.name ?? "");
    const reply = (text: string, isError = false) => ({
      content: [{ type: "text" as const, text }],
      ...(isError && { isError: true }),
    });
    try {
      switch (request.params.name) {
        case "devserver_start": {
          const result = await servers.start(name);
          if (result.state === "starting") {
            return reply(
              `'${name}' is still starting on port ${result.port} (${result.seconds} s so far). Call devserver_start("${name}") again to keep waiting, or devserver_logs("${name}") to see its output.`,
            );
          }
          return reply(
            `'${name}' ${result.already ? "is already running" : "is up"} at ${result.url} (port ${result.port}). It stops when your turn ends.`,
          );
        }
        case "devserver_stop":
          return reply(
            servers.stop(name)
              ? `'${name}' stopped.`
              : `'${name}' was not running.`,
          );
        case "devserver_logs":
          return reply(
            servers.logs(
              name,
              typeof args.lines === "number" ? args.lines : 100,
            ),
          );
        default:
          return reply(`unknown tool ${request.params.name}`, true);
      }
    } catch (err) {
      return reply(err instanceof Error ? err.message : String(err), true);
    }
  });

  // The turn is over when the client goes away: stop every server first.
  const quit = () => {
    servers.stopAll();
    process.exit(0);
  };
  process.stdin.on("end", quit);
  process.stdin.on("close", quit);
  process.on("SIGTERM", quit);
  process.on("SIGINT", quit);
  process.on("exit", () => servers.stopAll());
  await mcp.connect(new StdioServerTransport());
}

if (process.argv[1] && resolve(process.argv[1]) === THIS_FILE) {
  main().catch((err) => {
    process.stderr.write(
      `devserver: ${err instanceof Error ? err.message : err}\n`,
    );
    process.exit(1);
  });
}

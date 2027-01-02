// A temporary `serve` with the scripted Claude (scripts/demo-claude.mjs), and
// the memory and CPU of its whole process tree, read from /proc (Linux only).
import { execFileSync, spawn } from "node:child_process";
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { type AddressInfo, createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { pathToFileURL } from "node:url";

const ROOT = join(import.meta.dirname, "..", "..");
/** The human's own server (ADR 0018): never used here. */
export const RESERVED_PORT = 7777;
/** USER_HZ: the unit of the CPU times in /proc. */
const TICKS_PER_SECOND = 100;
const START_MS = 60_000;

type Proc = {
  pid: number;
  ppid: number;
  group: number;
  zombie: boolean;
  /** Own CPU ticks and those of the children it has reaped. */
  ticks: number;
};

function processes(): Proc[] {
  const found: Proc[] = [];
  for (const name of readdirSync("/proc")) {
    if (!/^\d+$/.test(name)) continue;
    try {
      const stat = readFileSync(`/proc/${name}/stat`, "utf8");
      // The command, in brackets, may hold spaces: fields start after it.
      const f = stat.slice(stat.lastIndexOf(")") + 2).split(" ");
      found.push({
        pid: Number(name),
        zombie: f[0] === "Z",
        ppid: Number(f[1]),
        group: Number(f[2]),
        ticks: [11, 12, 13, 14].reduce((sum, i) => sum + Number(f[i]), 0),
      });
    } catch {
      // It ended while being read.
    }
  }
  return found;
}

/** `root`, its descendants and whatever is left in its process group. */
function tree(root: number): Proc[] {
  const all = processes();
  const inTree = new Set([root]);
  for (let grown = true; grown; ) {
    grown = false;
    for (const p of all) {
      if (inTree.has(p.pid) || !(inTree.has(p.ppid) || p.group === root))
        continue;
      inTree.add(p.pid);
      grown = true;
    }
  }
  return all.filter((p) => inTree.has(p.pid));
}

function memoryKb(pid: number): { pss: number; rss: number } {
  try {
    const text = readFileSync(`/proc/${pid}/smaps_rollup`, "utf8");
    const of = (key: string) =>
      Number(new RegExp(`^${key}:\\s+(\\d+)`, "m").exec(text)?.[1] ?? 0);
    return { pss: of("Pss"), rss: of("Rss") };
  } catch {
    return { pss: 0, rss: 0 };
  }
}

export type Usage = {
  pssMb: { mean: number; max: number };
  rssMb: { mean: number; max: number };
  /** 100 is one core. */
  cpuPercent: number;
};

/** Samples the tree of `root` every `everyMs` until `stop`. */
export function sampleUsage(
  root: number,
  everyMs = 250,
): { stop: () => Usage } {
  const pss: number[] = [];
  const rss: number[] = [];
  const ticks = () => tree(root).reduce((sum, p) => sum + p.ticks, 0);
  const startTicks = ticks();
  const started = Date.now();
  const sample = () => {
    const each = tree(root).map((p) => memoryKb(p.pid));
    pss.push(each.reduce((sum, m) => sum + m.pss, 0) / 1024);
    rss.push(each.reduce((sum, m) => sum + m.rss, 0) / 1024);
  };
  sample();
  const timer = setInterval(sample, everyMs);
  const of = (values: number[]) => ({
    mean: values.reduce((sum, v) => sum + v, 0) / values.length,
    max: Math.max(...values),
  });
  return {
    stop: () => {
      clearInterval(timer);
      sample();
      const seconds = Math.max(0.001, (Date.now() - started) / 1000);
      const used = Math.max(0, ticks() - startTicks) / TICKS_PER_SECOND;
      return {
        pssMb: of(pss),
        rssMb: of(rss),
        cpuPercent: (used / seconds) * 100,
      };
    },
  };
}

function signal(pid: number, name: NodeJS.Signals | 0): boolean {
  try {
    process.kill(pid, name);
    return true;
  } catch {
    return false;
  }
}

async function freePort(): Promise<number> {
  for (;;) {
    const probe = createServer();
    await new Promise<void>((done) => probe.listen(0, "127.0.0.1", done));
    const { port } = probe.address() as AddressInfo;
    await new Promise((done) => probe.close(done));
    if (port !== RESERVED_PORT) return port;
  }
}

/** A server root of its own: `--agents` decides where rules and data/ are. */
function makeRoot(dir: string, agents: readonly string[]): void {
  for (const folder of ["rules", "config"]) {
    cpSync(join(ROOT, "agentbus", folder), join(dir, folder), {
      recursive: true,
    });
  }
  for (const folder of ["data", "home"]) mkdirSync(join(dir, folder));
  // A Claude agent's workspace has to be a git repository.
  execFileSync("git", ["init", "--quiet", dir]);
  writeBenchAgents(join(dir, "agents"), agents);
}

/** The ids of the scripted agents: a static one runs one turn at a time. */
export const benchAgents = (n: number): string[] =>
  Array.from({ length: n }, (_, i) => `bench-${i + 1}`);

/** One folder per agent in `agentsDir`, which must be inside a git repository. */
export function writeBenchAgents(
  agentsDir: string,
  agents: readonly string[],
): void {
  for (const id of agents) {
    mkdirSync(join(agentsDir, id), { recursive: true });
    writeFileSync(
      join(agentsDir, id, "agent.md"),
      [
        "---",
        `name: ${id}`,
        "description: Answers a scripted message for the infrastructure baseline.",
        // Not claude-sdk: the scripted CLI reads stdin to its end, which the
        // SDK leaves open, so the turn would never finish.
        "runner: claude-cli",
        "model: sonnet",
        // The runner needs one: the agent's own folder, inside the temporary one.
        "workspace: .",
        "can_message: []",
        "bash: []",
        "---",
        "You answer one message.",
        "",
      ].join("\n"),
    );
  }
}

function serverEnv(home: string): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = { ...process.env, HOME: home };
  for (const key of Object.keys(env)) {
    // A test runner's settings and any model credential stay out of the server.
    if (/^(VITEST|NODE_ENV$|FAKE_CLAUDE$|ANTHROPIC_|CLAUDE_CODE_)/.test(key))
      delete env[key];
  }
  return env;
}

export type Server = {
  url: string;
  token: string;
  pid: number;
  /** The last of what it printed. */
  output: () => string;
  stop: () => Promise<void>;
};

/**
 * Starts `serve` in a temporary folder, as a process group of its own. `stop`
 * ends the whole tree and removes the folder; so does the end of this process.
 */
export async function startServer(
  agents: readonly string[],
  parallel: number,
): Promise<Server> {
  const dir = mkdtempSync(join(tmpdir(), "infra-baseline-"));
  let pid: number | undefined;
  const output: string[] = [];

  const targets = () => (pid === undefined ? [] : tree(pid).map((p) => p.pid));
  const killNow = () => {
    const pids = targets();
    if (pid !== undefined) signal(-pid, "SIGKILL");
    for (const p of pids) signal(p, "SIGKILL");
    rmSync(dir, { recursive: true, force: true });
  };
  const interrupted = () => {
    killNow();
    process.exit(130);
  };
  const signals = ["SIGINT", "SIGTERM", "SIGHUP"] as const;
  for (const name of signals) process.on(name, interrupted);
  process.on("exit", killNow);

  const stop = async () => {
    if (pid !== undefined) {
      const pids = targets();
      signal(-pid, "SIGTERM");
      for (const p of pids) signal(p, "SIGTERM");
      const running = () =>
        processes().some(
          (p) => !p.zombie && (p.group === pid || pids.includes(p.pid)),
        );
      for (let i = 0; i < 30 && running(); i++) await sleep(100);
      for (const p of pids) signal(p, "SIGKILL");
    }
    killNow();
    for (const name of signals) process.off(name, interrupted);
    process.off("exit", killNow);
  };

  try {
    makeRoot(dir, agents);
    const port = await freePort();
    const urlFile = join(dir, "url");
    const child = spawn(
      process.execPath,
      [
        "--import",
        pathToFileURL(join(ROOT, "node_modules/tsx/dist/loader.mjs")).href,
        join(ROOT, "src", "cli.ts"),
        "serve",
        ...["--port", String(port), "--parallel", String(parallel)],
        ...["--db", join(dir, "data", "agents.db")],
        ...["--agents", join(dir, "agents")],
        ...["--memory", join(dir, "data", "memory")],
        ...["--worktrees", join(dir, "data", "worktrees")],
        ...["--claude-bin", join(ROOT, "scripts", "demo-claude.mjs")],
        ...["--url-file", urlFile],
      ],
      {
        cwd: dir,
        env: serverEnv(join(dir, "home")),
        detached: true,
        stdio: ["ignore", "pipe", "pipe"],
      },
    );
    pid = child.pid;
    let ended = false;
    child.on("exit", () => {
      ended = true;
    });
    child.on("error", (error) => {
      output.push(error.message);
      ended = true;
    });
    const keep = (chunk: Buffer) => {
      output.push(chunk.toString());
      output.splice(0, output.length - 40);
    };
    child.stdout.on("data", keep);
    child.stderr.on("data", keep);

    const deadline = Date.now() + START_MS;
    while (
      !existsSync(urlFile) ||
      !readFileSync(urlFile, "utf8").endsWith("\n")
    ) {
      if (ended || Date.now() > deadline) {
        throw new Error(`serve did not start:\n${output.join("")}`);
      }
      await sleep(100);
    }
    const url = new URL(readFileSync(urlFile, "utf8").trim());
    return {
      url: url.origin,
      token: url.searchParams.get("token") ?? "",
      pid: pid as number,
      output: () => output.join("").replace(/token=[\w-]+/g, "token=..."),
      stop,
    };
  } catch (error) {
    await stop();
    throw error;
  }
}

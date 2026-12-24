import { spawn } from "node:child_process";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { join } from "node:path";
import type { Hono } from "hono";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { waitNoticesCommand } from "../src/adapters/cli/notices-command.ts";
import {
  LOG_MAX_BYTES,
  logFile,
  logWaiter,
} from "../src/adapters/cli/notices-log.ts";
import { pidFile } from "../src/adapters/cli/notices-pids.ts";
import { createApp } from "../src/adapters/http/app.ts";
import { systemIds } from "../src/adapters/system/ids.ts";
import { subscribe } from "../src/core/app/notices.ts";
import type { Subscriber } from "../src/ports/store/subscription.ts";
import { systemClock } from "./clock.ts";
import { Harness, text } from "./harness.ts";
import { prolog } from "./prolog.ts";

const A: Subscriber = { caller: "external:term", session: "sess-a" };
const STDIN = '{"session_id":"sess-a","hook_event_name":"Stop"}';

let h: Harness;
let app: Hono;
let token: string;
let agentsDir: string;

beforeEach(() => {
  h = new Harness();
  h.setup({ planner: [], writer: [[text("Drafted.")]] });
  agentsDir = join(h.root, "agents");
  app = createApp({
    ids: systemIds,
    clock: systemClock,
    store: h.store,
    agentsDir,
    token: "page-token",
    port: 7777,
    taskPollMs: 10,
    ...prolog(agentsDir),
  });
  token = h.store.externals.add("term").token;
});
afterEach(() => h.cleanup());

const saveToken = (value = token) => {
  mkdirSync(join(h.root, "data", "externals"), { recursive: true });
  writeFileSync(join(h.root, "data", "externals", "term.token"), `${value}\n`);
};
const fetchVia: typeof fetch = async (url, init) =>
  app.request(String(url), init as RequestInit);

/** A followed task whose last notice wakes the session. */
const followWithWakingNotice = () => {
  h.store.tasks.create({
    id: "t_1",
    agent: "writer",
    requestedBy: "external:term",
    input: "Draft.",
  });
  subscribe(h.store, A, "task:t_1");
  h.store.tasks.setState("t_1", "working");
  h.store.tasks.setState("t_1", "input-required", { question: "Tone?" });
};

const run = (fetchImpl: typeof fetch = fetchVia) => {
  const errs: string[] = [];
  const code = waitNoticesCommand("term", 7777, {
    err: (t) => errs.push(t),
    fetch: fetchImpl,
    root: h.root,
    stdin: STDIN,
    retryMs: 1,
  });
  return { errs, code };
};

const logLines = (session = "sess-a") => {
  try {
    return readFileSync(join(h.root, logFile(session)), "utf8")
      .split("\n")
      .filter(Boolean);
  } catch {
    return [];
  }
};

const alive = (pid: number) => {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
};

/** A live process with `wait-notices` in its argv, like the hook's waiter. */
const fakeWaiter = () =>
  spawn(
    process.execPath,
    ["-e", "setTimeout(() => {}, 30000)", "wait-notices"],
    {
      stdio: "ignore",
    },
  );

describe("the waiter keeps waiting through a flaky server (ADR 0140)", () => {
  it("logs the first retry of each distinct reason once", async () => {
    saveToken();
    followWithWakingNotice();
    let calls = 0;
    const { code } = run(async (url, init) => {
      calls += 1;
      if (calls <= 2) return new Response("nope", { status: 503 });
      if (calls === 3) throw new Error("down");
      return fetchVia(url, init);
    });
    expect(await code).toBe(2);
    const retries = logLines().filter((l) => / retry /.test(l));
    expect(retries).toHaveLength(2);
    expect(retries[0]).toMatch(/ retry http 503$/);
    expect(retries[1]).toMatch(/ retry error$/);
  });

  it("retries after a 5xx and still wakes the session", async () => {
    saveToken();
    followWithWakingNotice();
    let calls = 0;
    const { errs, code } = run(async (url, init) => {
      calls += 1;
      if (calls === 1) return new Response("unavailable", { status: 503 });
      return fetchVia(url, init);
    });
    expect(await code).toBe(2);
    expect(errs[0]).toMatch(/input-required: "Tone\?"/);
  });

  it("retries after a body that is not JSON instead of throwing", async () => {
    saveToken();
    followWithWakingNotice();
    let calls = 0;
    const { errs, code } = run(async (url, init) => {
      calls += 1;
      if (calls === 1)
        return new Response("<html>oops</html>", { status: 200 });
      return fetchVia(url, init);
    });
    expect(await code).toBe(2);
    expect(errs[0]).toMatch(/input-required: "Tone\?"/);
  });

  it("ends with exit 0 on a refused token and logs the status", async () => {
    saveToken("wrong");
    const { code } = run();
    expect(await code).toBe(0);
    expect(logLines().at(-1)).toMatch(/ end http 401$/);
  });

  it("ends with exit 0 when nothing is followed and logs it", async () => {
    saveToken();
    const { code } = run();
    expect(await code).toBe(0);
    expect(logLines().some((l) => / end unsubscribed$/.test(l))).toBe(true);
  });
});

describe("the waiter's log (ADR 0140)", () => {
  it("logs the hook event on start, then each wake", async () => {
    saveToken();
    followWithWakingNotice();
    const { code } = run();
    expect(await code).toBe(2);
    const lines = logLines();
    const start = lines.findIndex((l) => / start Stop$/.test(l));
    const wake = lines.findIndex((l) => / wake 2$/.test(l));
    expect(start).toBeGreaterThanOrEqual(0);
    expect(wake).toBeGreaterThan(start);
  });

  it("rotates a log past 64 KB to .log.1 and starts a fresh one", () => {
    const path = join(h.root, logFile("sess-a"));
    mkdirSync(join(h.root, "data", "notices"), { recursive: true });
    writeFileSync(path, "x".repeat(LOG_MAX_BYTES + 1000));
    logWaiter(h.root, "sess-a", "end", "deadline");
    expect(existsSync(`${path}.1`)).toBe(true);
    expect(statSync(path).size).toBeLessThan(1024);
    expect(readFileSync(path, "utf8").trimEnd()).toMatch(/ end deadline$/);
  });
});

describe("the waiter's pid files (ADR 0140)", () => {
  it("never signals a live process that is not a waiter", async () => {
    saveToken();
    followWithWakingNotice();
    const sleeper = spawn("sleep", ["30"], { stdio: "ignore" });
    try {
      const pid = sleeper.pid as number;
      mkdirSync(join(h.root, "data", "notices"), { recursive: true });
      writeFileSync(join(h.root, pidFile("sess-a")), `${pid}\n`);
      let held = "";
      const { code } = run(async (url, init) => {
        held = readFileSync(join(h.root, pidFile("sess-a")), "utf8").trim();
        return fetchVia(url, init);
      });
      expect(await code).toBe(2);
      expect(held).toBe(String(process.pid));
      // Give a stray SIGTERM time to show up as an exit before looking.
      await Promise.race([
        new Promise((resolve) => sleeper.once("exit", resolve)),
        new Promise((resolve) => setTimeout(resolve, 300)),
      ]);
      expect(sleeper.signalCode).toBeNull();
      expect(alive(pid)).toBe(true);
    } finally {
      sleeper.kill("SIGKILL");
    }
  });

  it("stops the session's previous waiter with SIGTERM", async () => {
    saveToken();
    followWithWakingNotice();
    const old = fakeWaiter();
    try {
      mkdirSync(join(h.root, "data", "notices"), { recursive: true });
      writeFileSync(join(h.root, pidFile("sess-a")), `${old.pid}\n`);
      const { code } = run();
      expect(await code).toBe(2);
      await Promise.race([
        new Promise((resolve) => old.once("exit", resolve)),
        new Promise((resolve) => setTimeout(resolve, 2000)),
      ]);
      expect(old.signalCode).toBe("SIGTERM");
    } finally {
      old.kill("SIGKILL");
    }
  });

  it("keeps the pid file and process of another session's live waiter", async () => {
    saveToken();
    followWithWakingNotice();
    const other = fakeWaiter();
    try {
      mkdirSync(join(h.root, "data", "notices"), { recursive: true });
      const theirs = join(h.root, pidFile("sess-other"));
      writeFileSync(theirs, `${other.pid}\n`);
      const { code } = run();
      expect(await code).toBe(2);
      await Promise.race([
        new Promise((resolve) => other.once("exit", resolve)),
        new Promise((resolve) => setTimeout(resolve, 300)),
      ]);
      expect(existsSync(theirs)).toBe(true);
      expect(other.signalCode).toBeNull();
      expect(alive(other.pid as number)).toBe(true);
    } finally {
      other.kill("SIGKILL");
    }
  });

  it("sweeps the pid file of a dead process at start", async () => {
    saveToken();
    followWithWakingNotice();
    const short = spawn("true", [], { stdio: "ignore" });
    await new Promise((resolve) => short.once("exit", resolve));
    mkdirSync(join(h.root, "data", "notices"), { recursive: true });
    const stale = join(h.root, pidFile("other"));
    writeFileSync(stale, `${short.pid}\n`);
    const { code } = run();
    expect(await code).toBe(2);
    expect(existsSync(stale)).toBe(false);
  });
});

describe("a wake the session never showed is told again (ADR 0174)", () => {
  const transcript = () => join(h.root, "transcript.jsonl");
  const runWith = (event: string, fetchImpl: typeof fetch = fetchVia) => {
    const errs: string[] = [];
    const code = waitNoticesCommand("term", 7777, {
      err: (t) => errs.push(t),
      fetch: fetchImpl,
      root: h.root,
      stdin: JSON.stringify({
        session_id: "sess-a",
        hook_event_name: event,
        transcript_path: transcript(),
      }),
      retryMs: 1,
      deadlineMs: 200,
    });
    return { errs, code };
  };
  /** A server with nothing new: the poll returns at once. */
  const quiet: typeof fetch = async () =>
    Response.json({ subscribed: true, notices: [] });

  beforeEach(() => {
    saveToken();
    followWithWakingNotice();
    writeFileSync(transcript(), '{"type":"user"}\n');
  });

  it("wakes again with the lost notices when the transcript does not show the wake", async () => {
    const first = runWith("Stop");
    expect(await first.code).toBe(2);
    expect(first.errs.join("\n")).toContain("Tone?");
    // The woken turn never ran: the session comes back with no trace of it.
    const second = runWith("SessionStart", quiet);
    expect(await second.code).toBe(2);
    expect(second.errs.join("\n")).toContain("Tone?");
    expect(logLines().some((l) => / replay \d+$/.test(l))).toBe(true);
  });

  it("replays a lost wake once, not on every start", async () => {
    expect(await runWith("Stop").code).toBe(2);
    expect(await runWith("SessionStart", quiet).code).toBe(2);
    expect(await runWith("SessionStart", quiet).code).toBe(0);
  });

  it("does not replay a wake the transcript shows", async () => {
    const first = runWith("Stop");
    expect(await first.code).toBe(2);
    writeFileSync(
      transcript(),
      `{"type":"user"}\n${JSON.stringify({ type: "attachment", content: first.errs[0] })}\n`,
    );
    const second = runWith("Stop", quiet);
    expect(await second.code).toBe(0);
    expect(second.errs).toEqual([]);
  });
});

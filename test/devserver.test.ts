import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer, type Server } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import {
  type DevserverOptions,
  Devservers,
  devserver,
  freePort,
  RESERVED_PORTS,
} from "../src/adapters/capabilities/devserver.ts";
import {
  capabilityPrompt,
  capabilityServers,
  parseCapabilities,
} from "../src/adapters/capabilities/registry.ts";
import { stdioConnector } from "../src/adapters/capabilities/session.ts";
import { actionTerm } from "../src/adapters/swipl/facts.ts";

const fail = (problem: string): never => {
  throw new Error(problem);
};

const options = (raw: unknown): DevserverOptions =>
  devserver.parseOptions(raw, fail);

describe("devserver options", () => {
  it("takes commands as strings or { run, url_file }, with a default timeout", () => {
    expect(
      options({
        commands: {
          ui: "pnpm sandbox:ui {port}",
          web: { run: "pnpm dev --port {port}", url_file: "data/{port}/url" },
        },
      }),
    ).toEqual({
      commands: {
        ui: { run: "pnpm sandbox:ui {port}" },
        web: { run: "pnpm dev --port {port}", urlFile: "data/{port}/url" },
      },
      timeout: 180,
    });
    expect(options({ commands: { ui: "x" }, timeout: 30 }).timeout).toBe(30);
  });

  it("rejects missing commands, bad names, shell syntax, paths outside and bad timeouts", () => {
    expect(() => parseCapabilities(["devserver"], fail)).toThrow(
      "devserver: needs options",
    );
    expect(() => options({ commands: {} })).toThrow(
      "'commands' must map names to commands",
    );
    expect(() => options({ commands: { UI: "x" } })).toThrow(
      "command name 'UI'",
    );
    for (const run of [
      "pnpm dev | tee log",
      "pnpm dev && x",
      "PORT=$PORT pnpm dev",
      'pnpm "dev"',
      "rm -rf *",
    ]) {
      expect(() => options({ commands: { ui: run } })).toThrow(
        "runs without a shell",
      );
    }
    expect(() =>
      options({ commands: { ui: { run: "x", url_file: "../url" } } }),
    ).toThrow("'url_file' must be a path inside the working directory");
    expect(() =>
      options({ commands: { ui: { run: "x", url_file: "/etc/url" } } }),
    ).toThrow("'url_file' must be a path inside the working directory");
    expect(() => options({ commands: { ui: { cmd: "x" } } })).toThrow(
      "unknown key 'cmd'",
    );
    expect(() => options({ commands: { ui: "x" }, timeout: 0 })).toThrow(
      "'timeout' must be whole seconds",
    );
    expect(() => options({ commands: { ui: "x" }, port: 1 })).toThrow(
      "unknown option 'port'",
    );
  });

  it("runs this file with the server's Node and tsx, its options as JSON", () => {
    const parsed = options({ commands: { ui: "pnpm sandbox:ui {port}" } });
    const [entry] = capabilityServers(
      {
        id: "ux-evaluator",
        dir: "/project/agents/ux-evaluator",
        capabilities: [{ name: "devserver", options: parsed }],
      },
      { images: true },
    );
    expect(entry?.name).toBe("devserver");
    const { command, args } = entry?.server ?? { command: "", args: [] };
    expect(command).toBe(process.execPath);
    expect(args[0]).toBe("--import");
    expect(args[1]).toMatch(/tsx/);
    expect(args[2]).toMatch(
      /src[/\\]adapters[/\\]capabilities[/\\]devserver\.ts$/,
    );
    expect(JSON.parse(args[3] as string)).toEqual(parsed);
  });

  it("tells the agent its commands and gives the gate the command name", () => {
    const parsed = options({ commands: { ui: "pnpm sandbox:ui {port}" } });
    expect(
      capabilityPrompt({
        capabilities: [{ name: "devserver", options: parsed }],
      }),
    ).toContain("`ui` (`pnpm sandbox:ui {port}`)");
    expect(
      actionTerm({
        agent: "ux-evaluator",
        action: {
          kind: "tool",
          tool: "mcp__devserver__devserver_start",
          input: { name: "ui" },
        },
      }),
    ).toEqual([
      "tool",
      "mcp__devserver__devserver_start",
      ["capability", "devserver", "devserver_start", "ui"],
    ]);
  });
});

/** A server that prints, waits `delay` ms, listens on argv[2] and maybe writes a URL file. */
const FIXTURE = `
import { createServer } from "node:http";
import { mkdirSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
const port = Number(process.argv[2]);
const delay = Number(process.argv[3] ?? 0);
const urlFile = process.argv[4];
console.log("booting on", port, "PORT", process.env.PORT);
if (delay < 0) { console.error("broken config"); process.exit(3); }
setTimeout(() => {
  createServer((_req, res) => res.end("hello")).listen(port, "127.0.0.1", () => {
    console.log("listening");
    if (urlFile) {
      mkdirSync(dirname(urlFile), { recursive: true });
      writeFileSync(urlFile, "http://127.0.0.1:" + port + "/?token=abc\\n");
    }
  });
}, delay > 100000 ? 1e9 : delay);
`;

describe("freePort", () => {
  it("never hands out the server's or the human sandbox's port", async () => {
    const picks = [7777, 7799, 80, 41234];
    expect(await freePort(async () => picks.shift() as number)).toBe(41234);
    expect([...RESERVED_PORTS]).toEqual([7777, 7799]);
    await expect(freePort(async () => 7799)).rejects.toThrow(
      "no free port outside the reserved ones",
    );
  });
});

describe("Devservers", () => {
  let dir: string;
  let servers: Devservers | undefined;
  const run = (args: string) =>
    `${process.execPath} ${join(dir, "server.mjs")} {port} ${args}`;

  beforeAll(() => {
    dir = mkdtempSync(join(tmpdir(), "devserver-"));
    writeFileSync(join(dir, "server.mjs"), FIXTURE);
    return () => rmSync(dir, { recursive: true, force: true });
  });
  afterEach(() => {
    servers?.stopAll();
    servers = undefined;
  });

  const make = (
    raw: unknown,
    callWaitMs?: number,
    pickPort?: () => Promise<number>,
  ) => {
    servers = new Devservers(options(raw), dir, callWaitMs, pickPort);
    return servers;
  };

  it("starts a command on a free port, waits until it answers and stops it", async () => {
    const s = make({ commands: { app: run("300") } });
    const started = await s.start("app");
    if (started.state !== "ready") throw new Error("not ready");
    expect(started.url).toBe(`http://127.0.0.1:${started.port}/`);
    expect(started.already).toBe(false);
    expect(await (await fetch(started.url)).text()).toBe("hello");
    expect(s.logs("app")).toContain(
      `booting on ${started.port} PORT ${started.port}`,
    );
    expect(await s.start("app")).toMatchObject({ already: true });

    expect(s.stop("app")).toBe(true);
    await new Promise((r) => setTimeout(r, 300));
    await expect(fetch(started.url)).rejects.toThrow();
    expect(s.stop("app")).toBe(false);
    expect(s.logs("app")).toBe("'app' is not running.");
  });

  it("returns the URL the server writes to its url_file, not a stale one", async () => {
    const s = make({
      commands: {
        app: { run: run("200 out/{port}/url"), url_file: "out/{port}/url" },
      },
    });
    const started = await s.start("app");
    if (started.state !== "ready") throw new Error("not ready");
    expect(started.url).toBe(`http://127.0.0.1:${started.port}/?token=abc`);
  });

  it("reports a server that exits before it answers, with its output", async () => {
    const s = make({ commands: { app: run("-1") } });
    await expect(s.start("app")).rejects.toThrow(
      /'app' exited with 3 before it answered\. Last output:\n.*booting[\s\S]*broken config/,
    );
  });

  it("says so when another process took the port first, and a new start gets a new port", async () => {
    const squatter: Server = createServer();
    await new Promise<void>((r) => squatter.listen(0, "127.0.0.1", r));
    const address = squatter.address();
    const taken = typeof address === "object" && address ? address.port : 0;
    try {
      const picks = [taken];
      const s = make({ commands: { app: run("0") } }, undefined, async () =>
        picks.length > 0 ? (picks.shift() as number) : freePort(),
      );
      await expect(s.start("app")).rejects.toThrow(
        `Port ${taken} was taken by another process before it started; call devserver_start("app") again for a new port.`,
      );
      const again = await s.start("app");
      expect(again).toMatchObject({ state: "ready", already: false });
      expect(again.port).not.toBe(taken);
    } finally {
      squatter.close();
    }
  });

  it("says it is still starting when one call's wait runs out, then finishes on the next", async () => {
    const s = make({ commands: { app: run("1200") } }, 300);
    expect(await s.start("app")).toMatchObject({ state: "starting" });
    let result = await s.start("app");
    for (let i = 0; i < 10 && result.state === "starting"; i++) {
      result = await s.start("app");
    }
    expect(result).toMatchObject({ state: "ready", already: false });
  });

  it("stops a server that does not answer within the timeout", async () => {
    const s = make({ commands: { app: run("999999") }, timeout: 1 });
    await expect(s.start("app")).rejects.toThrow(
      /did not answer on port \d+ within 1 s; stopped/,
    );
    expect(s.logs("app")).toBe("'app' is not running.");
  });

  it("reports npm's missing script for dev and start in a project without them", async () => {
    const project = mkdtempSync(join(tmpdir(), "devserver-noscripts-"));
    writeFileSync(
      join(project, "package.json"),
      JSON.stringify({ name: "x", version: "1.0.0" }),
    );
    const s = new Devservers(
      options({
        commands: {
          dev: "npm run dev -- --port {port}",
          start: "npm start",
        },
        timeout: 30,
      }),
      project,
    );
    try {
      for (const name of ["dev", "start"]) {
        const started = s.start(name);
        await expect(started, name).rejects.toThrow(/before it answered/);
        await expect(started, name).rejects.toThrow(/Missing script/);
      }
    } finally {
      s.stopAll();
      rmSync(project, { recursive: true, force: true });
    }
  }, 40_000);

  it("does not let npm run a parent folder's script where there is no package.json", async () => {
    const parent = mkdtempSync(join(tmpdir(), "devserver-nopackage-"));
    writeFileSync(
      join(parent, "package.json"),
      JSON.stringify({ name: "x", scripts: { start: "echo parent ran" } }),
    );
    const project = join(parent, "repo");
    mkdirSync(project);
    const s = new Devservers(
      options({ commands: { start: "npm start" }, timeout: 30 }),
      project,
    );
    try {
      await expect(s.start("start")).rejects.toThrow(
        `'start' runs npm, and there is no package.json in ${project}`,
      );
    } finally {
      s.stopAll();
      rmSync(parent, { recursive: true, force: true });
    }
  }, 40_000);

  it("refuses names it was not given", async () => {
    const s = make({ commands: { app: run("0") } });
    await expect(s.start("other")).rejects.toThrow(
      "no command 'other' (one of app)",
    );
  });

  it("as an MCP server, stops what it started when the turn's client closes", async () => {
    const [entry] = capabilityServers(
      {
        id: "ux-evaluator",
        dir: "/project/agents/ux-evaluator",
        capabilities: [
          {
            name: "devserver",
            options: options({ commands: { app: run("0") } }),
          },
        ],
      },
      { images: false },
    );
    if (!entry) throw new Error("no server");
    const client = await stdioConnector("devserver", entry.server);
    expect((await client.listTools()).map((t) => t.name)).toEqual([
      "devserver_start",
      "devserver_stop",
      "devserver_logs",
    ]);
    const reply = await client.callTool("devserver_start", { name: "app" });
    const url = /http:\/\/127\.0\.0\.1:\d+\//.exec(reply)?.[0];
    expect(reply).toContain("is up at");
    expect(await (await fetch(url as string)).text()).toBe("hello");
    expect(await client.callTool("devserver_start", { name: "nope" })).toMatch(
      /^error: no command 'nope'/,
    );

    await client.close();
    await new Promise((r) => setTimeout(r, 500));
    await expect(fetch(url as string)).rejects.toThrow();
  }, 20_000);
});

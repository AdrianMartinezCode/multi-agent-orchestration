// `pnpm sandbox:tasks` (ADR 0070): the page with the real researcher
// (`agents/researcher` and its subagents) played by a scripted fake query(),
// so tasks run live through the gate, the queue and the SDK runner at no
// cost. An outside caller `external:term` is added; its token and the page
// URL are written to data/sandbox-tasks/. The acceptance test and the e2e
// test start the same sandbox.
import { execFileSync } from "node:child_process";
import {
  cpSync,
  mkdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { join, resolve } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { SqliteStore } from "../src/adapters/sqlite/sqlite-store.ts";
import { startStack } from "../src/main/stack.ts";
import { fakeResearcher } from "./fake-researcher.ts";

export type TasksSandbox = {
  url: string;
  port: number;
  store: SqliteStore;
  /** The bearer token of `external:term`. */
  externalToken: string;
  close: () => Promise<void>;
};

function gitWorkspace(path: string): void {
  mkdirSync(path, { recursive: true });
  writeFileSync(join(path, "README.md"), "Research runs land in runs/.\n");
  const git = (...args: string[]) =>
    execFileSync(
      "git",
      [
        "-c",
        "user.name=sandbox",
        "-c",
        "user.email=sandbox@localhost",
        ...args,
      ],
      { cwd: path, stdio: "pipe" },
    );
  git("init", "-q");
  git("add", ".");
  git("commit", "-q", "-m", "sandbox");
}

export async function startTasksSandbox(opts: {
  root: string;
  port: number;
  /** Pause between the fake researcher's steps; 0 in tests. */
  stepMs: number;
}): Promise<TasksSandbox> {
  const root = resolve(opts.root);
  rmSync(root, { recursive: true, force: true });
  mkdirSync(root, { recursive: true });
  cpSync(resolve("rules"), join(root, "rules"), { recursive: true });
  cpSync(resolve("config/models.json"), join(root, "config", "models.json"));
  const researcher = join(root, "agents", "researcher");
  cpSync(resolve("agents/researcher"), researcher, { recursive: true });
  // The researcher lists shared skills; without them its folder does not load.
  cpSync(resolve("shared/skills"), join(root, "shared", "skills"), {
    recursive: true,
  });
  rmSync(join(researcher, "memory"), { recursive: true, force: true });
  const spec = join(researcher, "agent.md");
  writeFileSync(
    spec,
    readFileSync(spec, "utf8").replace(
      /^workspace: .*$/m,
      "workspace: workspace",
    ),
  );
  gitWorkspace(join(root, "workspace"));
  const store = new SqliteStore(join(root, "agents.db"));
  const { token: externalToken } = store.externals.add("term");
  const stack = await startStack({
    store,
    agentsDir: join(root, "agents"),
    port: opts.port,
    // Never the real data/memory that live agents read (ADR 0125).
    memoryDir: join(root, "memory"),
    query: fakeResearcher({ stepMs: opts.stepMs }),
  });
  let stopping = false;
  const loop = (async () => {
    while (!stopping) {
      const { turns } = await stack.dispatcher.runUntilIdle({
        parallel: 4,
        pollMs: 100,
      });
      if (turns === 0) await sleep(100);
    }
  })();
  return {
    url: `http://127.0.0.1:${stack.port}/?token=${stack.token}`,
    port: stack.port,
    store,
    externalToken,
    close: async () => {
      stopping = true;
      await loop;
      await stack.close();
      store.close();
    },
  };
}

// Usage: tsx scripts/sandbox-tasks.ts [port]   (default 7799)
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const root = "data/sandbox-tasks";
  const sandbox = await startTasksSandbox({
    root,
    port: Number(process.argv[2] ?? 7799),
    stepMs: 1500,
  });
  writeFileSync(join(root, "url"), `${sandbox.url}\n`, { mode: 0o600 });
  writeFileSync(join(root, "external-token"), `${sandbox.externalToken}\n`, {
    mode: 0o600,
  });
  console.log(`serving on ${sandbox.url}`);
  console.log(
    `external:term → AGENTBUS_URL=http://127.0.0.1:${sandbox.port} AGENTBUS_TOKEN=$(cat ${root}/external-token)`,
  );
}

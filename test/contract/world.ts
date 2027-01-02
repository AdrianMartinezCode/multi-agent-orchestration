// The world of the contract golden tests (HTTP here; MCP and CLI can reuse it):
// a temp project copied from `root/`, a database seeded by scripts/seed-demo.ts
// under a fixed date, and the app built as `startStack` builds it, without a
// server. Nothing reads the repo's agents/, teams/, workflows/ or data/, no
// model is called and nothing is spawned by the fakes.

import { createHash } from "node:crypto";
import { cpSync, mkdirSync, mkdtempSync, realpathSync, rmSync } from "node:fs";
import { createRequire, syncBuiltinESMExports } from "node:module";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import type { Hono } from "hono";
import { vi } from "vitest";
import { loadModelsConfig } from "../../src/adapters/out/definitions/models.ts";
import { loadSources } from "../../src/adapters/out/definitions/sources.ts";
import { EventBus } from "../../src/adapters/out/memory/event-bus.ts";
import { SqliteDatabase } from "../../src/adapters/out/sqlite/sqlite-database.ts";
import { PrologEngine } from "../../src/adapters/out/swipl/engine.ts";
import { systemIds } from "../../src/adapters/out/system/ids.ts";
import { systemClock } from "../../src/adapters/out/system/system-clock.ts";
import { OpenTurnRegistry } from "../../src/core/engine/open-turn.registry.ts";
import { RunningTurnRegistry } from "../../src/core/engine/running-turn.registry.ts";
import { TraceSettings } from "../../src/core/gate/domain/model/trace-settings.ts";
import { ListLoadableRootsQuery } from "../../src/features/plugins/queries/list-loadable-roots/list-loadable-roots.query.ts";
import { prologDeps } from "../../src/main/deps.ts";
import { wireFeatures } from "../../src/main/features.ts";
import { modelCatalogOf, modelModule } from "../../src/main/model.module.ts";
import { pluginRootModule } from "../../src/main/plugin-root.module.ts";
import { RULES } from "../definitions.ts";
import { Masker } from "../features/golden.ts";
import { fsProject } from "../support/agents.ts";
import { createApp } from "../support/app.ts";

export const TOKEN = "test-token";
export const PORT = 7777;
export const BASE = `http://127.0.0.1:${PORT}`;
export const HOOK_SECRET = "hook-secret";

const REPO = join(import.meta.dirname, "..", "..");
const FIXTURE = join(import.meta.dirname, "root");
/** Every date in the world counts from here; after the seed's own fixed dates. */
const NOW = Date.parse("2026-12-21T12:00:00.000Z");

const nodeCrypto = createRequire(import.meta.url)("node:crypto");

/**
 * Makes `randomUUID` and `randomBytes` count instead of being random, and moves
 * the faked clock one second per id, so ids, their order and what hashes them
 * (such as the eval splits) are the same in every run.
 */
function fakeIds() {
  const real = {
    randomUUID: nodeCrypto.randomUUID,
    randomBytes: nodeCrypto.randomBytes,
  };
  let n = 0;
  const next = () => {
    n += 1;
    vi.setSystemTime(Date.now() + 1000);
    return createHash("sha256").update(`id-${n}`).digest();
  };
  nodeCrypto.randomUUID = () => {
    const h = next().toString("hex");
    return `${h.slice(0, 8)}-${h.slice(8, 12)}-4${h.slice(13, 16)}-8${h.slice(17, 20)}-${h.slice(20, 32)}`;
  };
  nodeCrypto.randomBytes = (size: number) => next().subarray(0, size);
  syncBuiltinESMExports();
  return {
    /** Starts the ids of a new copy of the database at `from`. */
    reset: (from: number) => {
      n = from;
    },
    restore: () => {
      Object.assign(nodeCrypto, real);
      syncBuiltinESMExports();
    },
  };
}

/**
 * Fixes what the cases would otherwise read from the shell: the time zone, the
 * home folder, git's variables and what the models config names. Returns how to
 * put the environment back.
 */
function fixEnv(root: string) {
  const saved = { ...process.env };
  process.env.TZ = "UTC";
  process.env.HOME = join(root, "home");
  delete process.env.CLAUDE_CONFIG_DIR;
  delete process.env.XDG_CONFIG_HOME;
  // `GIT_DIR` and the like would answer for another repo than the folder asked.
  for (const name of Object.keys(process.env)) {
    if (name.startsWith("GIT_")) delete process.env[name];
  }
  // A temp folder inside a repo of the machine's is still not part of it.
  process.env.GIT_CEILING_DIRECTORIES = dirname(root);
  const models = loadModelsConfig(join(root, "config", "models.json"));
  for (const { apiKeyEnv, baseURLEnv } of Object.values(models.providers)) {
    if (apiKeyEnv) process.env[apiKeyEnv] = "contract-key";
    if (baseURLEnv) delete process.env[baseURLEnv];
  }
  return () => {
    for (const name of Object.keys(process.env)) {
      if (!(name in saved)) delete process.env[name];
    }
    Object.assign(process.env, saved);
  };
}

/** A date and time, and a number under a key that `Masker` reads as one. */
const TIMES =
  /\d{4}-\d\d-\d\d[T ][\d:.]+Z?|(?<="(?:\w*[aA]t|ts|time|\w*[dD]uration\w*|\w*Ms)":)\d+(?:\.\d+)?/g;

/**
 * `Masker`, plus the repo's path, every git or content hash, and the ids it
 * does not know: short ids, `t-` threads, `rp_` reports, `mc_` changes and
 * `n_` notes. Times and durations keep their value: `Date` is faked, so they
 * are the same in every run.
 */
class ContractMasker extends Masker {
  private readonly others = new Map<string, string>();

  override mask<T>(value: T): T {
    // Out of `Masker`'s sight, and back once it is done.
    const kept: string[] = [];
    const placed = JSON.stringify(value)
      // The repo's path goes first: a worktree's folder name looks like a task id.
      .replaceAll(REPO, "<repo>")
      .replace(TIMES, (time) => `<kept${kept.push(time) - 1}>`)
      // A number's stand-in is a string until it is put back.
      .replace(/":(<kept\d+>)/g, '":"#$1"');
    const text = JSON.stringify(super.mask(JSON.parse(placed)))
      .replace(/\b([0-9a-f]{64}|[0-9a-f]{40})\b/g, "<hash>")
      // Line numbers in the gate's rules move with any rule edit.
      .replace(/(\.pl):\d+/g, "$1:<line>")
      .replace(
        /\b(?:(?:rp|mc)_[0-9a-f-]{8,}|n_[0-9a-f]{12}|t-[0-9a-f]{8}|(?=\d*[a-f])[0-9a-f]{8})\b/g,
        (id) => {
          let label = this.others.get(id);
          if (!label) {
            label = `<id${this.others.size}>`;
            this.others.set(id, label);
          }
          return label;
        },
      )
      .replace(
        /"#<kept(\d+)>"|<kept(\d+)>/g,
        (_, num, str) => `${kept[Number(num ?? str)]}`,
      );
    return JSON.parse(text) as T;
  }
}

/** Object keys sorted, and a long list cut to its head and a digest of the rest. */
function compact(value: unknown, keep: number): unknown {
  if (Array.isArray(value)) {
    const items = value.map((v) => compact(v, keep));
    if (items.length <= keep) return items;
    const rest = JSON.stringify(items.slice(keep));
    return [
      ...items.slice(0, keep),
      {
        "<more>": items.length - keep,
        "<digest>": createHash("sha256")
          .update(rest)
          .digest("hex")
          .slice(0, 16),
      },
    ];
  }
  if (typeof value !== "object" || value === null) return value;
  return Object.fromEntries(
    Object.entries(value)
      .sort(([a], [b]) => (a < b ? -1 : 1))
      .map(([k, v]) => [k, compact(v, keep)]),
  );
}

/** The seed's gate decisions, as scripts/seed-gate.ts, on the fixture's builder. */
async function seedGate(store: SqliteDatabase, agentsDir: string) {
  const { loadSpecs } = await import("../support/definitions.ts");
  const { PrologActionPolicy } = await import(
    "../../src/adapters/out/swipl/prolog-action.policy.ts"
  );
  const { PrologRules } = await import("../../src/adapters/out/swipl/rules.ts");
  const { auditDetail } = await import(
    "../../src/core/gate/domain/model/gate-result.ts"
  );
  const { teamsDirFor } = await import(
    "../../src/core/agent/domain/model/team.ts"
  );
  const rules = new PrologRules(
    await PrologEngine.start(),
    RULES,
    agentsDir,
    teamsDirFor(agentsDir),
  );
  const specs = loadSpecs(agentsDir);
  const builder = specs.find((s) => s.id === "builder");
  if (!builder) {
    const { loadAgents } = await import(
      "../../src/adapters/out/definitions/agents.ts"
    );
    for (const a of loadAgents(agentsDir)) a.load();
    throw new Error(`no builder in ${specs.map((s) => s.id).join(", ")}`);
  }
  for (const [mode, command, tainted] of [
    ["all", "git status", false],
    ["all", "git status", true],
    ["all", "git push --force origin fix/greet-typo", false],
    ["all", "pnpm test && rm -rf build", false],
    ["off", "git diff", true],
  ] as const) {
    const gate = new PrologActionPolicy({
      rules,
      agents: () => specs,
      traceMode: () => mode,
    });
    const result = await gate.decide({
      agent: "builder",
      spec: builder,
      action: { kind: "tool", tool: "Bash", input: { command } },
      workdir: "/home/demo/repo",
      thread: {
        id: "t-demo-fix",
        hops: 0,
        turns: 0,
        ...(tainted && { tainted }),
      },
    });
    store.audit({
      agent: "builder",
      action: "tool:Bash",
      args: { command },
      decision: result.decision,
      rule: result.rule,
      ...auditDetail(result),
    });
  }
}

/** Runs scripts/seed-demo.ts once, in this process, into `db`. */
async function seed(db: string, root: string) {
  // The two places where the seed would read the repo's own definitions.
  vi.doMock("../../scripts/seed-gate.ts", () => ({
    seedGate: (store: SqliteDatabase) => seedGate(store, join(root, "agents")),
  }));
  const rubrics = "../../src/features/evals/adapters/out/fs/rubrics.ts";
  vi.doMock(rubrics, async () => {
    const real =
      await vi.importActual<
        typeof import("../../src/features/evals/adapters/out/fs/rubrics.ts")
      >(rubrics);
    return { loadRubrics: () => real.loadRubrics(root) };
  });
  const argv = process.argv;
  const log = console.log;
  process.argv = [argv[0] ?? "node", "seed-demo.ts", db];
  console.log = () => {};
  try {
    await import("../../scripts/seed-demo.ts");
  } finally {
    process.argv = argv;
    console.log = log;
    vi.doUnmock("../../scripts/seed-gate.ts");
    vi.doUnmock(rubrics);
  }
}

export type Opened = {
  app: Hono;
  store: SqliteDatabase;
  events: EventBus;
  project: ReturnType<typeof fsProject>;
  memoryRoot: string;
  /** The turns whose tokens `/mcp` accepts. */
  turns: OpenTurnRegistry;
  /** A request to the app with the page token; `headers` replace it. */
  request: (
    path: string,
    init?: {
      method?: string;
      body?: string;
      headers?: Record<string, string>;
    },
  ) => Promise<Response>;
  close: () => void;
};

export type World = {
  root: string;
  /** A fresh copy of the seeded data and an app on it; close it before the next. */
  open: (over?: Partial<Pick<ReturnType<typeof prologDeps>, "gate">>) => Opened;
  /** Masked, key-sorted, lists longer than `keep` cut; labels start over per call. */
  mask: (value: unknown, keep?: number) => unknown;
  dispose: () => void;
};

export async function buildWorld(): Promise<World> {
  wireFeatures();
  vi.useFakeTimers({ toFake: ["Date"] });
  vi.setSystemTime(NOW);
  const ids = fakeIds();
  const root = realpathSync(mkdtempSync(join(tmpdir(), "contract-")));
  // The plugins of the seeded registry are the repo's test/fixtures/plugins:
  // its paths are relative to the folder the tests run in.
  cpSync(FIXTURE, root, { recursive: true });
  const restoreEnv = fixEnv(root);
  mkdirSync(join(root, "home"));

  const data = join(root, "data");
  const pristine = join(root, "pristine");
  mkdirSync(data);
  const db = join(data, "agents.db");
  await seed(db, root);
  cpSync(data, pristine, { recursive: true });

  const agentsDir = join(root, "agents");
  const pluginsFile = join(data, "plugins.json");
  const memoryRoot = join(data, "memory");
  const engine = await PrologEngine.start();
  let current: SqliteDatabase;
  const { listLoadableRoots } = pluginRootModule({
    file: pluginsFile,
    serverRoot: root,
  });
  const pluginRoots = () =>
    listLoadableRoots.execute(new ListLoadableRootsQuery());
  const project = fsProject(agentsDir, pluginRoots, memoryRoot);
  const prologOpts = {
    engine,
    rulesDir: RULES,
    agentsDir,
    plugins: pluginRoots,
    granted: (agent: string, key: string) =>
      current.approvals.grantFor(agent, key) !== null,
    traceMode: (agent: string) =>
      TraceSettings.modeFor(current.traceSettings.get(), agent),
  };
  const prolog = prologDeps(prologOpts);
  const sources = loadSources(join(root, "config", "events.json"), {
    WEBHOOK_CI_SECRET: HOOK_SECRET,
  });

  const open: World["open"] = (over = {}) => {
    rmSync(data, { recursive: true, force: true });
    cpSync(pristine, data, { recursive: true });
    ids.reset(100_000);
    vi.setSystemTime(NOW + 86_400_000);
    const store = new SqliteDatabase(db);
    current = store;
    const events = new EventBus();
    const cancels = new RunningTurnRegistry(systemClock);
    cancels.follow(events);
    const turns = new OpenTurnRegistry(systemIds);
    const app = createApp({
      store,
      agentsDir,
      worktreesDir: join(data, "worktrees"),
      token: TOKEN,
      port: PORT,
      events,
      turns,
      cancels,
      clock: systemClock,
      ids: systemIds,
      // No git: the folder a task names is taken or refused by its name.
      workspace: {
        repoTop: (_root, path) =>
          path === "/home/demo/nowhere"
            ? { error: `no folder ${path}` }
            : { workspace: path },
      },
      project,
      ...prolog,
      ...over,
      rulesDir: RULES,
      webhooks: sources.webhooks,
      models: modelModule({
        catalog: modelCatalogOf(
          join(root, "config", "models.json"),
          systemClock,
          {},
        ),
      }),
      memoryRoot,
      pluginsFile,
      taskPollMs: 5,
      warn: () => {},
    });
    return {
      app,
      store,
      events,
      project,
      memoryRoot,
      turns,
      request: async (path, init = {}) =>
        app.request(`${BASE}${path}`, {
          method: init.method ?? "GET",
          headers: init.headers ?? {
            authorization: `Bearer ${TOKEN}`,
            "content-type": "application/json",
          },
          ...(init.body !== undefined && { body: init.body }),
        }),
      close: () => store.close(),
    };
  };

  return {
    root,
    open,
    mask: (value, keep = 8) =>
      compact(
        new ContractMasker(root).mask(JSON.parse(JSON.stringify(value))),
        keep,
      ),
    dispose: () => {
      ids.restore();
      vi.useRealTimers();
      restoreEnv();
      rmSync(root, { recursive: true, force: true });
    },
  };
}

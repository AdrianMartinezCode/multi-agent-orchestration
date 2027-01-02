// `pnpm sandbox:routing` (ADR 0062): the page with three native agents whose
// models are served by a local fake OpenAI-compatible server, so fallback and
// routing show live at no cost.
//   helper → chain `free`: primary (always 429) then backup
//   triage → router `by-task`: messages about a bug go to `coder`, others to `free`
//   steady → fixed model `backup`: no fallback
// The e2e test (test/e2e) starts the same sandbox on a free port.
import { cpSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import { SqliteDatabase } from "../src/adapters/out/sqlite/sqlite-database.ts";
import { wireFeatures } from "../src/main/features.ts";
import { startStack } from "../src/main/stack.ts";
import { startFakeOpenAI } from "./fake-openai.ts";

const AGENTS: Record<string, string> = {
  helper: "model: free\ncan_message: []",
  triage: "model: by-task\ntags: [eng]\ncan_message: []",
  steady: "model: backup\ncan_message: []",
};

export type RoutingSandbox = { url: string; close: () => Promise<void> };

export async function startRoutingSandbox(opts: {
  root: string;
  port: number;
}): Promise<RoutingSandbox> {
  const root = resolve(opts.root);
  rmSync(root, { recursive: true, force: true });
  mkdirSync(root, { recursive: true });
  const fake = await startFakeOpenAI(0);
  cpSync(resolve("agentbus/rules"), join(root, "rules"), { recursive: true });
  for (const [id, frontmatter] of Object.entries(AGENTS)) {
    mkdirSync(join(root, "agents", id), { recursive: true });
    writeFileSync(
      join(root, "agents", id, "agent.md"),
      `---\n${frontmatter}\n---\nAnswer in one line.\n`,
    );
  }
  const modelsConfig = join(root, "models.json");
  writeFileSync(
    modelsConfig,
    JSON.stringify(
      {
        providers: { fake: { baseURL: fake.url } },
        models: {
          primary: { provider: "fake", model: "primary-429", context: 32768 },
          backup: {
            provider: "fake",
            model: "backup",
            context: 32768,
            price: { input: 0.5, output: 1.5 },
          },
          coder: { provider: "fake", model: "coder", context: 131072 },
        },
        chains: { free: { models: ["primary", "backup"] } },
        routers: {
          "by-task": {
            rules: [
              { name: "code", when: { match: "\\bbug\\b" }, use: "coder" },
            ],
            default: "free",
          },
        },
      },
      null,
      2,
    ),
  );
  // Opening the database reads the features' migrations.
  wireFeatures();
  const store = new SqliteDatabase(join(root, "agents.db"));
  const stack = await startStack({
    store,
    agentsDir: join(root, "agents"),
    port: opts.port,
    modelsConfig,
    // Never the real data/memory that live agents read (ADR 0125).
    memoryDir: join(root, "memory"),
  });
  let stopping = false;
  const loop = (async () => {
    while (!stopping) {
      const { turns } = await stack.dispatcher.runUntilIdle({
        parallel: 4,
        pollMs: 200,
      });
      if (turns === 0) await sleep(200);
    }
  })();
  return {
    url: `http://127.0.0.1:${stack.port}/?token=${stack.token}`,
    close: async () => {
      stopping = true;
      await loop;
      await stack.close();
      store.close();
      await fake.close();
    },
  };
}

// Usage: tsx scripts/sandbox-routing.ts [port]   (default 7799)
// The page URL (with its token) is written to data/sandbox-routing/url.
if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const root = "data/sandbox-routing";
  const sandbox = await startRoutingSandbox({
    root,
    port: Number(process.argv[2] ?? 7799),
  });
  writeFileSync(join(root, "url"), `${sandbox.url}\n`, { mode: 0o600 });
  console.log(`serving on ${sandbox.url}`);
}

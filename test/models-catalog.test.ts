import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { models as modelsCommand } from "../src/adapters/cli/models-command.ts";
import { FsAgent as Agent } from "../src/adapters/definitions/agents.ts";
import { fsDefinitions } from "../src/adapters/definitions/definitions.ts";
import { ModelCatalog } from "../src/core/app/models/catalog.ts";
import { ChainModel } from "../src/core/app/models/chain.ts";
import { RouterModel } from "../src/core/app/models/router.ts";
import { parseModelsConfig } from "../src/core/domain/models/config.ts";
import type { TurnEvent } from "../src/core/domain/types.ts";
import type { ModelAdapter } from "../src/ports/model.ts";
import type { ModelFactory, ModelSpec } from "../src/ports/models.ts";
import { systemClock } from "./clock.ts";

const config = parseModelsConfig(
  {
    providers: {
      groq: {
        baseURL: "https://example.invalid/v1",
        apiKeyEnv: "GROQ_API_KEY",
      },
    },
    models: {
      g: { provider: "groq", model: "llama" },
      // Port 9 refuses connections, whether or not Ollama runs here.
      o: {
        provider: "ollama",
        model: "qwen3:8b",
        baseURL: "http://127.0.0.1:9/v1",
      },
    },
    chains: { free: { models: ["g", "o"] } },
    routers: { r: { rules: [], default: "free" } },
  },
  "test",
);

/** A model that always fails with a connection error, standing in for a down server. */
class DownModel implements ModelAdapter {
  constructor(readonly id: string) {}
  // biome-ignore lint/correctness/useYield: always throws
  async *complete(): AsyncIterable<TurnEvent> {
    throw Object.assign(new Error("Connection error."), { status: 503 });
  }
  cost(): number {
    return 0;
  }
}

/** Records what the catalog asks for and builds a fake instead of a client. */
function fakeFactory() {
  const specs: ModelSpec[] = [];
  const factory: ModelFactory = {
    create(spec) {
      specs.push(spec);
      return new DownModel(spec.id);
    },
  };
  return { factory, specs };
}

describe("ModelCatalog", () => {
  it("asks the factory for each model with its resolved settings", () => {
    const { factory, specs } = fakeFactory();
    const c = new ModelCatalog(
      config,
      systemClock,
      { GROQ_API_KEY: "k" },
      factory,
    );
    const g = c.get("g");
    expect(g).toBeInstanceOf(DownModel);
    expect(c.get("g")).toBe(g);
    expect(specs).toEqual([
      {
        id: "g",
        provider: "groq",
        model: "llama",
        baseURL: "https://example.invalid/v1",
        apiKey: "k",
        maxRetries: 1,
        timeoutMs: 120_000,
      },
    ]);
  });

  it("builds the right adapter for each kind of name, once", () => {
    const c = new ModelCatalog(
      config,
      systemClock,
      { GROQ_API_KEY: "k" },
      fakeFactory().factory,
    );
    expect(c.get("g")).toBeInstanceOf(DownModel);
    expect(c.get("free")).toBeInstanceOf(ChainModel);
    expect(c.get("r")).toBeInstanceOf(RouterModel);
    expect(c.get("g > o")).toBeInstanceOf(ChainModel);
    expect(c.get("free")).toBe(c.get("free"));
    expect(c.kind("g > o")).toBe("inline");
    expect(c.kind("g > nope")).toBeUndefined();
    expect(() => c.get("nope")).toThrow(
      /Unknown model alias "nope" \(known: g, o, free, r\)/,
    );
  });

  it("a fixed model needs its key; a chain skips the model without one", async () => {
    const c = new ModelCatalog(config, systemClock, {}, fakeFactory().factory);
    expect(() => c.get("g")).toThrow(/GROQ_API_KEY is not set/);
    // The chain tries g (no key: 401, cooled down) then o, which refuses connections.
    const chain = c.get("g > o");
    const events: TurnEvent[] = [];
    await expect(async () => {
      for await (const e of chain.complete({
        model: "x",
        messages: [],
        tools: [],
      }))
        events.push(e);
    }).rejects.toThrow(/g: failed \(auth\)/);
    expect(c.health.snapshot().g?.lastReason).toBe("auth");
  });

  it("views the catalog without keys", () => {
    const view = new ModelCatalog(
      config,
      systemClock,
      { GROQ_API_KEY: "secret-key" },
      fakeFactory().factory,
    ).view();
    expect(JSON.stringify(view)).not.toContain("secret-key");
    expect(view.providers.find((p) => p.name === "groq")).toEqual({
      name: "groq",
      baseURL: "https://example.invalid/v1",
      keyEnv: "GROQ_API_KEY",
      keySet: true,
    });
    expect(view.providers.find((p) => p.name === "ollama")?.keySet).toBe(true);
    expect(view.chains).toEqual([
      { name: "free", models: ["g", "o"], strategy: "priority" },
    ]);
  });
});

describe("agent.md model and tags", () => {
  let root: string | undefined;
  afterEach(() => {
    if (root) rmSync(root, { recursive: true, force: true });
  });
  const agent = (frontmatter: string) => {
    root = mkdtempSync(join(tmpdir(), "agent-models-"));
    const dir = join(root, "agents", "a");
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "agent.md"), `---\n${frontmatter}\n---\nPrompt.\n`);
    return new Agent({ dir });
  };

  it("reads a list as an inline chain and keeps tags", () => {
    const spec = agent(
      "model: [groq-llama, default]\ntags: [eng, fast]",
    ).load();
    expect(spec.model).toBe("groq-llama > default");
    expect(spec.tags).toEqual(["eng", "fast"]);
  });

  it("rejects bad tags and a chain for a Claude agent", () => {
    expect(() => agent("model: m\ntags: oops").load()).toThrow(
      /"tags" must be a list/,
    );
    expect(() =>
      agent("route: claude-code\nworkspace: .\nmodel: [sonnet, opus]").load(),
    ).toThrow(/"model" must be one Claude model/);
  });
});

describe("pnpm cli models", () => {
  it("prints providers, models, chains, routers and what agents use, never keys", () => {
    const root = mkdtempSync(join(tmpdir(), "models-cli-"));
    try {
      const file = join(root, "models.json");
      writeFileSync(
        file,
        JSON.stringify({
          providers: {
            groq: { baseURL: "https://g/v1", apiKeyEnv: "GROQ_API_KEY" },
          },
          models: {
            g: { provider: "groq", model: "llama", limits: { rpm: 30 } },
          },
          chains: { free: { models: ["g"] } },
          routers: {
            r: {
              rules: [{ name: "code", when: { match: "bug" }, use: "g" }],
              default: "free",
            },
          },
        }),
      );
      for (const [id, model] of [
        ["a", "free"],
        ["b", "g"],
      ]) {
        mkdirSync(join(root, "agents", id as string), { recursive: true });
        writeFileSync(
          join(root, "agents", id as string, "agent.md"),
          `---\nmodel: ${model}\n---\nP.\n`,
        );
      }
      const lines: string[] = [];
      modelsCommand(
        {
          store: undefined as never,
          agentsDir: join(root, "agents"),
          definitions: fsDefinitions(join(root, "agents")),
          out: (l) => lines.push(l),
        },
        systemClock,
        file,
        { GROQ_API_KEY: "secret" },
      );
      const text = lines.join("\n");
      expect(text).not.toContain("secret");
      expect(text).toContain("groq  https://g/v1  (GROQ_API_KEY set)");
      expect(text).toContain(
        "openrouter  https://openrouter.ai/api/v1  (OPENROUTER_API_KEY NOT SET)",
      );
      expect(text).toContain("g  groq/llama  (30 rpm)");
      expect(text).toContain("free  g  [priority]");
      expect(text).toContain('code: {"match":"bug"} → g');
      expect(text).toContain("a  free  (chain)");
      expect(text).toContain("b  g  (fixed)");
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  const AGY =
    "runner: antigravity-cli\nmodel: gemini-4-hydrogen-low\nworkspace: .";
  const CLAUDE = "route: claude-code\nworkspace: .\nmodel: sonnet";

  /** The lines `models` prints for a root holding these agents' frontmatter. */
  const printed = (agents: Record<string, string>) => {
    const root = mkdtempSync(join(tmpdir(), "models-cli-"));
    try {
      const file = join(root, "models.json");
      writeFileSync(
        file,
        JSON.stringify({
          providers: { groq: { baseURL: "https://g/v1" } },
          models: { g: { provider: "groq", model: "llama" } },
          chains: { free: { models: ["g"] } },
        }),
      );
      for (const [id, frontmatter] of Object.entries(agents)) {
        mkdirSync(join(root, "agents", id), { recursive: true });
        writeFileSync(
          join(root, "agents", id, "agent.md"),
          `---\n${frontmatter}\n---\nP.\n`,
        );
      }
      const lines: string[] = [];
      modelsCommand(
        {
          store: undefined as never,
          agentsDir: join(root, "agents"),
          definitions: fsDefinitions(join(root, "agents")),
          out: (l) => lines.push(l),
        },
        systemClock,
        file,
        {},
      );
      return lines;
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  };

  it("lists an antigravity-cli agent with its model and runner, beside provider agents, and no claude-cli agent", () => {
    const lines = printed({
      a: "model: free",
      agy: AGY,
      b: "model: g",
      "claude-dev": CLAUDE,
    });
    expect(lines).toContain("agents:");
    expect(lines).toContain("  agy  gemini-4-hydrogen-low  (antigravity-cli)");
    expect(lines).toContain("  a  free  (chain)");
    expect(lines).toContain("  b  g  (fixed)");
    expect(lines.join("\n")).not.toContain("claude-dev");
  });

  it("heads the agents section agents: when the only one listed is an antigravity agent", () => {
    const without = printed({ "claude-dev": CLAUDE });
    expect(without).toContain("agents: none use a provider route");

    const lines = printed({ agy: AGY, "claude-dev": CLAUDE });
    expect(lines).not.toContain("agents: none use a provider route");
    expect(lines.slice(lines.indexOf("agents:"))).toEqual([
      "agents:",
      "  agy  gemini-4-hydrogen-low  (antigravity-cli)",
    ]);
  });
});

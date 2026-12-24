import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { type FakeOpenAI, startFakeOpenAI } from "../scripts/fake-openai.ts";
import type { AgentDetails } from "../src/adapters/http/agent-route.ts";
import { SqliteStore } from "../src/adapters/sqlite/sqlite-store.ts";
import type { TurnStep } from "../src/core/domain/steps.ts";
import { type Stack, startStack } from "../src/main/stack.ts";
import type { TurnOutcome } from "../src/ports/runner.ts";
import { RULES_DIR } from "./prolog.ts";

// The real stack and catalog against an OpenAI-compatible HTTP server (ADR 0062).

let fake: FakeOpenAI;
let root: string;
let store: SqliteStore;
let stack: Stack;
let outcomes: TurnOutcome[];

beforeAll(async () => {
  fake = await startFakeOpenAI();
});
afterAll(() => fake.close());

beforeEach(async () => {
  for (const k of Object.keys(fake.calls)) delete fake.calls[k];
  root = mkdtempSync(join(tmpdir(), "routing-test-"));
  const agents: Record<string, string> = {
    chainy: "model: free",
    inline: "model: [primary, backup]",
    routy: "model: by-task\ntags: [eng]",
    fixed: "model: broken",
  };
  for (const [id, fm] of Object.entries(agents)) {
    mkdirSync(join(root, "agents", id), { recursive: true });
    writeFileSync(
      join(root, "agents", id, "agent.md"),
      `---\n${fm}\n---\nAnswer briefly.\n`,
    );
  }
  writeFileSync(
    join(root, "models.json"),
    JSON.stringify({
      providers: { fake: { baseURL: fake.url } },
      models: {
        primary: {
          provider: "fake",
          model: "primary-429",
          price: { input: 1, output: 2 },
        },
        backup: {
          provider: "fake",
          model: "backup",
          price: { input: 1, output: 2 },
        },
        coder: { provider: "fake", model: "coder" },
        broken: { provider: "fake", model: "x-down" },
      },
      chains: { free: { models: ["primary", "backup"] } },
      routers: {
        "by-task": {
          rules: [
            {
              name: "code",
              when: { match: "\\bbug\\b", tags: ["eng"] },
              use: "coder",
            },
          ],
          default: "free",
        },
      },
    }),
  );
  store = new SqliteStore(join(root, "agents.db"));
  outcomes = [];
  stack = await startStack({
    store,
    agentsDir: join(root, "agents"),
    rulesDir: RULES_DIR,
    port: 0,
    modelsConfig: join(root, "models.json"),
    onTurn: (o) => outcomes.push(o),
  });
  return async () => {
    await stack.close();
    store.close();
    rmSync(root, { recursive: true, force: true });
  };
});

const get = async <T>(path: string): Promise<T> => {
  const res = await fetch(`http://127.0.0.1:${stack.port}${path}`, {
    headers: { authorization: `Bearer ${stack.token}` },
  });
  return (await res.json()) as T;
};

/** The steps of the agent's `index`th latest turn, from the per-turn route. */
const stepsOf = async (agent: string, index = 0): Promise<TurnStep[]> => {
  const turn = (await get<AgentDetails>(`/api/agents/${agent}`)).turns[index];
  return get<TurnStep[]>(`/api/agents/${agent}/turns/${turn?.messageId}/steps`);
};

const tell = (to: string, body: string) =>
  store.enqueue({
    thread: `t-${to}`,
    from: "human",
    to,
    kind: "tell",
    body,
    hops: 0,
  });

describe("routing through the stack", () => {
  it("falls back on 429, stores the attempts, then skips the cooling model", async () => {
    tell("chainy", "hello there");
    await stack.dispatcher.runUntilIdle();
    expect(outcomes.map((o) => o.status)).toEqual(["done"]);
    const details = await get<AgentDetails>("/api/agents/chainy");
    const turn = details.turns[0];
    expect(turn?.output).toBe("Answer from backup: hello there");
    expect(turn?.metrics?.model).toBe("backup");
    // 120 input and 12 output tokens at $1 / $2 per million.
    expect(turn?.metrics?.costUsd).toBeCloseTo(0.000144, 9);
    const step = (await stepsOf("chainy")).find((s) => s.kind === "model_call");
    expect(step).toMatchObject({
      model: "backup",
      attempts: [
        {
          model: "primary",
          outcome: "failed",
          reason: "rate_limited",
          status: 429,
        },
        { model: "backup", outcome: "ok" },
      ],
    });

    tell("chainy", "again");
    await stack.dispatcher.runUntilIdle();
    expect(fake.calls).toEqual({ "primary-429": 1, backup: 2 });

    const models = await get<{
      health: Record<string, { coolUntil?: number; lastReason?: string }>;
    }>("/api/models");
    expect(models.health.primary?.lastReason).toBe("rate_limited");
    // Retry-After: 60 from the server.
    expect(models.health.primary?.coolUntil).toBeGreaterThan(
      Date.now() + 50_000,
    );
  });

  it("shares health between a named chain and an inline chain", async () => {
    tell("chainy", "one");
    await stack.dispatcher.runUntilIdle();
    tell("inline", "two");
    await stack.dispatcher.runUntilIdle();
    expect(fake.calls["primary-429"]).toBe(1);
    const step = (await stepsOf("inline"))[0];
    expect(step).toMatchObject({
      attempts: [
        { model: "primary", outcome: "skipped", reason: "cooling" },
        { model: "backup" },
      ],
    });
  });

  it("routes by rule, and records the route step", async () => {
    tell("routy", "there is a bug in the parser");
    tell("routy", "write a haiku");
    await stack.dispatcher.runUntilIdle();
    const turns = (await get<AgentDetails>("/api/agents/routy")).turns;
    expect(turns.map((t) => t.output).sort()).toEqual([
      "Answer from backup: write a haiku",
      "Answer from coder: there is a bug in the parser",
    ]);
    const routes = (
      await Promise.all(turns.map((_, i) => stepsOf("routy", i)))
    ).map((steps) => steps.find((s) => s.kind === "route"));
    expect(routes).toEqual(
      expect.arrayContaining([
        { kind: "route", router: "by-task", rule: "code", target: "coder" },
        { kind: "route", router: "by-task", rule: "default", target: "free" },
      ]),
    );
  });

  it("a fixed model has no fallback: its failure releases the message", async () => {
    tell("fixed", "hi");
    await stack.dispatcher.runUntilIdle();
    expect(outcomes[0]?.status).toBe("released");
    expect(outcomes[0]?.error).toMatch(/503/);
  });

  it("lists what each agent's model names", async () => {
    const cards =
      await get<{ id: string; modelKind?: string }[]>("/api/agents");
    expect(Object.fromEntries(cards.map((c) => [c.id, c.modelKind]))).toEqual({
      chainy: "chain",
      fixed: "model",
      inline: "inline",
      routy: "router",
    });
  });
});

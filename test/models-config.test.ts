import { describe, expect, it } from "vitest";
import { loadModelsConfig } from "../src/adapters/definitions/models.ts";
import { parseModelsConfig } from "../src/core/domain/models/config.ts";

const parse = (raw: unknown) => parseModelsConfig(raw, "models.json");

const base = {
  providers: {
    groq: {
      baseURL: "https://api.groq.com/openai/v1",
      apiKeyEnv: "GROQ_API_KEY",
    },
  },
  models: {
    a: { provider: "groq", model: "llama", limits: { rpm: 2 } },
    b: { provider: "openrouter", model: "x:free" },
    c: { provider: "ollama", model: "qwen3:8b", tools: false },
  },
};

describe("models config v2", () => {
  it("loads providers, models, chains and routers, with built-in providers", () => {
    const c = parse({
      ...base,
      chains: { free: { models: ["a", "b"] } },
      routers: {
        r: {
          rules: [{ name: "code", when: { match: "bug" }, use: "a > c" }],
          default: "free",
        },
      },
    });
    expect(Object.keys(c.providers).sort()).toEqual([
      "groq",
      "ollama",
      "openrouter",
    ]);
    expect(c.models.a?.limits).toEqual({ rpm: 2 });
    expect(c.chains.free).toEqual({ models: ["a", "b"], strategy: "priority" });
    expect(c.routers.r?.rules[0]).toEqual({
      name: "code",
      when: { match: "bug" },
      use: "a > c",
    });
  });

  it("still loads the old flat format as models only", () => {
    const c = parse({ default: { provider: "openrouter", model: "m" } });
    expect(c.models.default?.model).toBe("m");
    expect(c.chains).toEqual({});
  });

  it("loads the repo config", () => {
    const c = loadModelsConfig();
    expect(c.models.default?.provider).toBe("openrouter");
    expect(Object.keys(c.chains).length).toBeGreaterThan(0);
    expect(Object.keys(c.routers).length).toBeGreaterThan(0);
  });

  it("names the entry and field on a bad value", () => {
    expect(() =>
      parse({ models: { a: { provider: "nope", model: "m" } } }),
    ).toThrow(/"models.a.provider" must be one of: openrouter, ollama/);
    expect(() =>
      parse({ ...base, chains: { x: { models: ["a", "zzz"] } } }),
    ).toThrow(/"chains.x.models" names unknown model "zzz"/);
    expect(() =>
      parse({ ...base, chains: { x: { models: ["a"], strategy: "random" } } }),
    ).toThrow(/"chains.x.strategy" must be one of: priority, round-robin/);
    expect(() => parse({ ...base, chains: { a: { models: ["b"] } } })).toThrow(
      /"chains.a" is also a model name/,
    );
    expect(() =>
      parse({ ...base, routers: { a: { rules: [], default: "b" } } }),
    ).toThrow(/"routers.a" is also a model or chain name/);
    expect(() =>
      parse({ ...base, routers: { r: { rules: [], default: "nope" } } }),
    ).toThrow(/"routers.r.default" names unknown model or chain "nope"/);
    expect(() =>
      parse({
        ...base,
        routers: {
          r: { rules: [{ when: { match: "(" }, use: "a" }], default: "a" },
        },
      }),
    ).toThrow(/"routers.r.rules\[0\].when.match" is not a valid regex/);
    expect(() =>
      parse({
        ...base,
        routers: {
          r: { rules: [{ when: { size: 3 }, use: "a" }], default: "a" },
        },
      }),
    ).toThrow(/"routers.r.rules\[0\].when.size" is not a condition/);
    expect(() => parse({ providers: { p: { apiKeyEnv: "K" } } })).toThrow(
      /"providers.p.baseURL" is required/,
    );
    expect(() =>
      parse({
        models: { a: { provider: "ollama", model: "m", limits: { rpm: 0 } } },
      }),
    ).toThrow(/"models.a.limits.rpm" must be a positive integer/);
    expect(() =>
      parse({
        models: { a: { provider: "ollama", model: "m", price: { input: 1 } } },
      }),
    ).toThrow(/"models.a.price" must be/);
  });

  it("rejects names that would read as inline chains", () => {
    expect(() =>
      parse({ models: { "a>b": { provider: "ollama", model: "m" } } }),
    ).toThrow(/"models.a>b" must not contain ">"/);
  });
});

import { readFileSync } from "node:fs";

// `config/models.json` (ADR 0062): providers, models, chains and routers in
// one name space. The old flat format (alias → { provider, model }) still loads.

/** An OpenAI-compatible endpoint. The key is read from `apiKeyEnv`, never stored here. */
export type ProviderEntry = {
  baseURL?: string;
  /** An environment variable that overrides `baseURL` when set. */
  baseURLEnv?: string;
  /** The environment variable holding the key; unset means keyless (a local server). */
  apiKeyEnv?: string;
  /** Per-call timeout; defaults to 120 s. */
  timeoutMs?: number;
};

export type Limits = { rpm?: number; rpd?: number };
/** US dollars per million tokens. */
export type Price = { input: number; output: number };

/** One model on one provider. */
export type ModelEntry = {
  provider: string;
  model: string;
  /** Overrides the provider's base URL for this model. */
  baseURL?: string;
  /** Context window in tokens (ADR 0053). */
  context?: number;
  /** False: cannot call tools, so skipped while the agent has tools. */
  tools?: boolean;
  limits?: Limits;
  price?: Price;
};

export type Strategy = "priority" | "round-robin";
export const STRATEGIES: readonly Strategy[] = ["priority", "round-robin"];

/** An ordered fallback list of models. */
export type ChainEntry = { models: string[]; strategy: Strategy };

/** All given conditions must hold. */
export type RuleWhen = {
  agent?: string[];
  tags?: string[];
  from?: string[];
  match?: string;
  minTokens?: number;
  maxTokens?: number;
};
export type RouterRule = { name: string; when: RuleWhen; use: string };
export type RouterEntry = { rules: RouterRule[]; default: string };

export type ModelsConfig = {
  providers: Record<string, ProviderEntry>;
  models: Record<string, ModelEntry>;
  chains: Record<string, ChainEntry>;
  routers: Record<string, RouterEntry>;
};

/** Built in, so a config without `providers` keeps working. */
export const BUILTIN_PROVIDERS: Record<string, ProviderEntry> = {
  openrouter: {
    baseURL: "https://openrouter.ai/api/v1",
    apiKeyEnv: "OPENROUTER_API_KEY",
  },
  ollama: {
    baseURL: "http://127.0.0.1:11434/v1",
    baseURLEnv: "OLLAMA_BASE_URL",
  },
};

/** `a > b > c`: an inline chain of model names. */
export const INLINE_SEPARATOR = ">";

export function splitInline(name: string): string[] {
  return name
    .split(INLINE_SEPARATOR)
    .map((n) => n.trim())
    .filter((n) => n !== "");
}

export class ModelsConfigError extends Error {
  constructor(file: string, where: string, problem: string) {
    super(`${file}: "${where}" ${problem}`);
    this.name = "ModelsConfigError";
  }
}

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj =>
  typeof v === "object" && v !== null && !Array.isArray(v);
const isPosInt = (v: unknown): v is number =>
  Number.isInteger(v) && (v as number) > 0;
const isStrings = (v: unknown): v is string[] =>
  Array.isArray(v) && v.every((x) => typeof x === "string" && x.trim() !== "");

export function loadModelsConfig(path = "config/models.json"): ModelsConfig {
  return parseModelsConfig(JSON.parse(readFileSync(path, "utf8")), path);
}

/** Checks every entry and every reference; errors name the entry and field. */
export function parseModelsConfig(raw: unknown, file: string): ModelsConfig {
  if (!isObj(raw)) {
    throw new ModelsConfigError(file, "(root)", "must be an object");
  }
  const sections = ["providers", "models", "chains", "routers"];
  const v2 = sections.some((s) => s in raw);
  const section = (key: string): Obj => {
    const value = v2 ? raw[key] : key === "models" ? raw : undefined;
    if (value === undefined) return {};
    if (!isObj(value))
      throw new ModelsConfigError(file, key, "must be an object");
    return value;
  };
  const err = (where: string, problem: string) =>
    new ModelsConfigError(file, where, problem);

  const providers: Record<string, ProviderEntry> = { ...BUILTIN_PROVIDERS };
  for (const [id, e] of Object.entries(section("providers"))) {
    providers[id] = parseProvider(e, `providers.${id}`, err);
  }
  const named = (kind: string, name: string) => {
    const at = v2 ? `${kind}.${name}` : name;
    if (name.includes(INLINE_SEPARATOR)) {
      throw err(at, `must not contain "${INLINE_SEPARATOR}"`);
    }
    return at;
  };
  const models: Record<string, ModelEntry> = {};
  for (const [name, e] of Object.entries(section("models"))) {
    models[name] = parseModel(e, named("models", name), providers, err);
  }
  const chains: Record<string, ChainEntry> = {};
  for (const [name, e] of Object.entries(section("chains"))) {
    chains[name] = parseChain(e, named("chains", name), models, err);
  }
  const taken = new Set(Object.keys(models));
  for (const name of Object.keys(chains)) {
    if (taken.has(name)) throw err(`chains.${name}`, "is also a model name");
    taken.add(name);
  }
  const routers: Record<string, RouterEntry> = {};
  for (const [name, e] of Object.entries(section("routers"))) {
    if (taken.has(name)) {
      throw err(`routers.${name}`, "is also a model or chain name");
    }
    routers[name] = parseRouter(e, named("routers", name), models, chains, err);
  }
  return { providers, models, chains, routers };
}

type Err = (where: string, problem: string) => ModelsConfigError;

function parseProvider(e: unknown, at: string, err: Err): ProviderEntry {
  if (!isObj(e)) throw err(at, "must be an object");
  const out: ProviderEntry = {};
  for (const key of ["baseURL", "baseURLEnv", "apiKeyEnv"] as const) {
    const value = e[key];
    if (value === undefined) continue;
    if (typeof value !== "string" || value === "") {
      throw err(`${at}.${key}`, "must be a non-empty string");
    }
    out[key] = value;
  }
  if (!out.baseURL && !out.baseURLEnv) {
    throw err(`${at}.baseURL`, "is required");
  }
  if (e.timeoutMs !== undefined) {
    if (!isPosInt(e.timeoutMs)) {
      throw err(`${at}.timeoutMs`, "must be a positive integer");
    }
    out.timeoutMs = e.timeoutMs;
  }
  return out;
}

function parseModel(
  e: unknown,
  at: string,
  providers: Record<string, ProviderEntry>,
  err: Err,
): ModelEntry {
  if (!isObj(e)) throw err(at, "must be an object");
  if (typeof e.provider !== "string" || !(e.provider in providers)) {
    throw err(
      `${at}.provider`,
      `must be one of: ${Object.keys(providers).join(", ")}`,
    );
  }
  if (typeof e.model !== "string" || e.model === "") {
    throw err(`${at}.model`, "must be a non-empty string");
  }
  const out: ModelEntry = { provider: e.provider, model: e.model };
  if (e.baseURL !== undefined) {
    if (typeof e.baseURL !== "string" || e.baseURL === "") {
      throw err(`${at}.baseURL`, "must be a non-empty string");
    }
    out.baseURL = e.baseURL;
  }
  if (e.context !== undefined) {
    if (!isPosInt(e.context)) {
      throw err(`${at}.context`, "must be a positive integer");
    }
    out.context = e.context;
  }
  if (e.tools !== undefined) {
    if (typeof e.tools !== "boolean") {
      throw err(`${at}.tools`, "must be true or false");
    }
    out.tools = e.tools;
  }
  if (e.limits !== undefined) {
    if (!isObj(e.limits)) throw err(`${at}.limits`, "must be an object");
    const limits: Limits = {};
    for (const key of ["rpm", "rpd"] as const) {
      const value = e.limits[key];
      if (value === undefined) continue;
      if (!isPosInt(value)) {
        throw err(`${at}.limits.${key}`, "must be a positive integer");
      }
      limits[key] = value;
    }
    out.limits = limits;
  }
  if (e.price !== undefined) {
    const p = e.price;
    const ok = (n: unknown) => typeof n === "number" && n >= 0;
    if (!isObj(p) || !ok(p.input) || !ok(p.output)) {
      throw err(
        `${at}.price`,
        "must be { input, output } in USD per million tokens",
      );
    }
    out.price = { input: p.input as number, output: p.output as number };
  }
  return out;
}

function parseChain(
  e: unknown,
  at: string,
  models: Record<string, ModelEntry>,
  err: Err,
): ChainEntry {
  if (!isObj(e)) throw err(at, "must be an object");
  if (!isStrings(e.models) || e.models.length === 0) {
    throw err(`${at}.models`, "must be a non-empty list of model names");
  }
  for (const m of e.models) {
    if (!(m in models)) throw err(`${at}.models`, `names unknown model "${m}"`);
  }
  const strategy = e.strategy ?? "priority";
  if (!STRATEGIES.includes(strategy as Strategy)) {
    throw err(`${at}.strategy`, `must be one of: ${STRATEGIES.join(", ")}`);
  }
  return { models: e.models, strategy: strategy as Strategy };
}

/** A router target: a model, a chain, or an inline chain of models. */
function checkTarget(
  target: unknown,
  at: string,
  models: Record<string, ModelEntry>,
  chains: Record<string, ChainEntry>,
  err: Err,
): string {
  if (typeof target !== "string" || target.trim() === "") {
    throw err(at, "must name a model or chain");
  }
  const parts = splitInline(target);
  if (parts.length > 1) {
    for (const p of parts) {
      if (!(p in models)) throw err(at, `names unknown model "${p}"`);
    }
  } else if (!(target in models) && !(target in chains)) {
    throw err(at, `names unknown model or chain "${target}"`);
  }
  return target.trim();
}

function parseRouter(
  e: unknown,
  at: string,
  models: Record<string, ModelEntry>,
  chains: Record<string, ChainEntry>,
  err: Err,
): RouterEntry {
  if (!isObj(e)) throw err(at, "must be an object");
  if (!Array.isArray(e.rules)) throw err(`${at}.rules`, "must be a list");
  const rules = e.rules.map((r: unknown, i: number): RouterRule => {
    const rat = `${at}.rules[${i}]`;
    if (!isObj(r)) throw err(rat, "must be an object");
    const name =
      typeof r.name === "string" && r.name !== "" ? r.name : `rule ${i + 1}`;
    return {
      name,
      when: parseWhen(r.when, `${rat}.when`, err),
      use: checkTarget(r.use, `${rat}.use`, models, chains, err),
    };
  });
  return {
    rules,
    default: checkTarget(e.default, `${at}.default`, models, chains, err),
  };
}

function parseWhen(e: unknown, at: string, err: Err): RuleWhen {
  if (e === undefined) return {};
  if (!isObj(e)) throw err(at, "must be an object");
  const out: RuleWhen = {};
  for (const key of ["agent", "tags", "from"] as const) {
    const value = e[key];
    if (value === undefined) continue;
    const list = typeof value === "string" ? [value] : value;
    if (!isStrings(list))
      throw err(`${at}.${key}`, "must be a list of strings");
    out[key] = list;
  }
  if (e.match !== undefined) {
    if (typeof e.match !== "string" || e.match === "") {
      throw err(`${at}.match`, "must be a non-empty regular expression");
    }
    try {
      new RegExp(e.match, "i");
    } catch (x) {
      throw err(`${at}.match`, `is not a valid regex: ${(x as Error).message}`);
    }
    out.match = e.match;
  }
  for (const key of ["minTokens", "maxTokens"] as const) {
    const value = e[key];
    if (value === undefined) continue;
    if (!isPosInt(value))
      throw err(`${at}.${key}`, "must be a positive integer");
    out[key] = value;
  }
  const known = ["agent", "tags", "from", "match", "minTokens", "maxTokens"];
  for (const key of Object.keys(e)) {
    if (!known.includes(key)) {
      throw err(`${at}.${key}`, `is not a condition (${known.join(", ")})`);
    }
  }
  return out;
}

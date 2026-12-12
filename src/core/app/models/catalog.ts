import {
  type ChainEntry,
  type ModelEntry,
  type ModelsConfig,
  type RouterEntry,
  splitInline,
} from "../../../models/config.ts";
import type { Clock } from "../../../ports/clock.ts";
import type { ModelAdapter } from "../../../ports/model.ts";
import type { ModelFactory } from "../../../ports/models.ts";
import { Health } from "../../domain/models/health.ts";
import type { TurnEvent } from "../../domain/types.ts";
import { ChainModel, type Member } from "./chain.ts";
import { RouterModel } from "./router.ts";

// Names → adapters (ADR 0062): a model, a chain, a router, or an inline chain
// (`a > b`). Adapters are built on first use and reused, so chains keep their
// round-robin position and every chain shares one health tracker.

const DEFAULT_TIMEOUT_MS = 120_000;

export type NameKind = "model" | "chain" | "router" | "inline";

/** What the API and the CLI show; never a key, only whether it is set. */
export type CatalogView = {
  providers: {
    name: string;
    baseURL: string;
    keyEnv?: string;
    keySet: boolean;
  }[];
  models: (ModelEntry & { name: string })[];
  chains: (ChainEntry & { name: string })[];
  routers: (RouterEntry & { name: string })[];
  health: ReturnType<Health["snapshot"]>;
};

/** Stands in for a model whose key is missing: a chain skips it like a 401. */
class MissingKey implements ModelAdapter {
  constructor(
    readonly id: string,
    private readonly env: string,
  ) {}
  // biome-ignore lint/correctness/useYield: always throws
  async *complete(): AsyncIterable<TurnEvent> {
    throw Object.assign(
      new Error(`${this.env} is not set (see .env.example)`),
      {
        status: 401,
      },
    );
  }
  cost(): number {
    return 0;
  }
}

export class ModelCatalog {
  readonly health: Health;
  private readonly direct = new Map<string, ModelAdapter>();
  private readonly composed = new Map<string, ModelAdapter>();

  constructor(
    readonly config: ModelsConfig,
    private readonly clock: Clock,
    /** Where provider keys are read from; `main/` passes the process environment. */
    private readonly env: NodeJS.ProcessEnv,
    /** Builds the client for each model; `main/` passes the OpenAI one. */
    private readonly factory: ModelFactory,
  ) {
    this.health = new Health(
      () => clock.now(),
      (m) => config.models[m]?.limits,
    );
  }

  kind(name: string): NameKind | undefined {
    if (name in this.config.models) return "model";
    if (name in this.config.chains) return "chain";
    if (name in this.config.routers) return "router";
    const parts = splitInline(name);
    if (parts.length > 1 && parts.every((p) => p in this.config.models)) {
      return "inline";
    }
    return undefined;
  }

  /** The adapter for a name; throws on an unknown name, or a fixed model without its key. */
  get(name: string): ModelAdapter {
    const kind = this.kind(name);
    if (kind === "model") return this.model(name);
    if (!kind) {
      const known = [
        ...Object.keys(this.config.models),
        ...Object.keys(this.config.chains),
        ...Object.keys(this.config.routers),
      ];
      throw new Error(
        `Unknown model alias "${name}" (known: ${known.join(", ") || "none"})`,
      );
    }
    let adapter = this.composed.get(name);
    if (!adapter) {
      adapter = this.compose(name, kind);
      this.composed.set(name, adapter);
    }
    return adapter;
  }

  private compose(name: string, kind: NameKind): ModelAdapter {
    if (kind === "router") {
      const router = this.config.routers[name] as RouterEntry;
      return new RouterModel(name, router, (target) => this.get(target));
    }
    const chain: ChainEntry =
      kind === "chain"
        ? (this.config.chains[name] as ChainEntry)
        : { models: splitInline(name), strategy: "priority" };
    const members: Member[] = chain.models.map((m) => {
      const entry = this.config.models[m] as ModelEntry;
      return {
        adapter: this.leaf(m, 0) ?? new MissingKey(m, this.keyEnv(m) ?? "key"),
        ...(entry.tools !== undefined && { tools: entry.tools }),
        ...(entry.context !== undefined && { context: entry.context }),
      };
    });
    return new ChainModel(
      name,
      members,
      this.health,
      this.clock,
      chain.strategy,
    );
  }

  /** A fixed model: one client retry, as before chains existed. */
  private model(name: string): ModelAdapter {
    let adapter = this.direct.get(name);
    if (!adapter) {
      const leaf = this.leaf(name, 1);
      if (!leaf) {
        throw new Error(`${this.keyEnv(name)} is not set (see .env.example)`);
      }
      adapter = leaf;
      this.direct.set(name, adapter);
    }
    return adapter;
  }

  private keyEnv(name: string): string | undefined {
    const entry = this.config.models[name] as ModelEntry;
    return this.config.providers[entry.provider]?.apiKeyEnv;
  }

  /** Undefined when the provider needs a key that is not set. */
  private leaf(name: string, maxRetries: number): ModelAdapter | undefined {
    const entry = this.config.models[name] as ModelEntry;
    const provider = this.config.providers[entry.provider];
    if (!provider) throw new Error(`model "${name}": unknown provider`);
    const keyEnv = provider.apiKeyEnv;
    const apiKey = keyEnv ? this.env[keyEnv] : "none"; // keyless servers ignore it
    if (!apiKey) return undefined;
    return this.factory.create({
      id: name,
      provider: entry.provider,
      model: entry.model,
      baseURL: this.baseURL(entry),
      apiKey,
      maxRetries,
      timeoutMs: provider.timeoutMs ?? DEFAULT_TIMEOUT_MS,
      ...(entry.context !== undefined && { contextWindow: entry.context }),
      ...(entry.price && { price: entry.price }),
    });
  }

  private baseURL(entry: ModelEntry): string {
    const p = this.config.providers[entry.provider];
    const fromEnv = p?.baseURLEnv ? this.env[p.baseURLEnv] : undefined;
    return entry.baseURL ?? fromEnv ?? p?.baseURL ?? "";
  }

  view(): CatalogView {
    const c = this.config;
    return {
      providers: Object.entries(c.providers).map(([name, p]) => ({
        name,
        baseURL: (p.baseURLEnv && this.env[p.baseURLEnv]) || p.baseURL || "",
        ...(p.apiKeyEnv && { keyEnv: p.apiKeyEnv }),
        keySet: !p.apiKeyEnv || Boolean(this.env[p.apiKeyEnv]),
      })),
      models: Object.entries(c.models).map(([name, m]) => ({ name, ...m })),
      chains: Object.entries(c.chains).map(([name, ch]) => ({ name, ...ch })),
      routers: Object.entries(c.routers).map(([name, r]) => ({ name, ...r })),
      health: this.health.snapshot(),
    };
  }
}

import type { BaseContext, Interceptor } from "../core/app/chain/types.ts";
import type { Action } from "../core/domain/types.ts";
import { approvals } from "./approvals/index.ts";
import { feedback } from "./feedback/index.ts";
import { memory } from "./memory/index.ts";
import { plans } from "./plans/index.ts";
import { questions } from "./questions/index.ts";
import { tasks } from "./tasks/index.ts";
import type {
  CliCommand,
  ExternalPart,
  ExternalTool,
  Feature,
  FeatureAction,
  FeatureTool,
  FieldSpec,
  Migration,
} from "./types.ts";
import { workflows } from "./workflows/index.ts";

/** Every feature, in load order (ADR 0128). Core code reads only this file's exports. */
export const FEATURES: Feature[] = [
  // First, so agents see the task tools right after send_message (ADR 0137).
  tasks,
  workflows,
  plans,
  memory,
  feedback,
  questions,
  approvals,
];

/** A clash between features, found when the registry loads. */
export class RegistryError extends Error {
  override name = "RegistryError";
}

export type Registry = {
  features: Feature[];
  /** Feature tools by call name. */
  tools: Map<string, FeatureTool & { feature: string }>;
  /** Feature tools by the action kind they make. */
  terms: Map<string, FeatureTool & { feature: string }>;
  fields: Map<string, FieldSpec & { feature: string }>;
  factNames: Map<string, string>;
  migrations: (Migration & { feature: string })[];
  /** Each feature's store factory, in load order; read by the SQLite store only. */
  stores: { feature: string; build: NonNullable<Feature["stores"]> }[];
  /** Typed against the base context, so they run on every path. */
  interceptors: Interceptor<BaseContext>[];
  routes: { feature: string; mount: NonNullable<Feature["routes"]> }[];
  cli: Map<string, CliCommand & { feature: string }>;
  external: Map<string, ExternalTool & { feature: string }>;
  /** Each feature's external part, in load order. */
  externalParts: (ExternalPart & { feature: string })[];
};

/** Adds `value` under `key`, or throws when another feature already has it. */
function claim<T>(
  map: Map<string, T>,
  key: string,
  value: T,
  what: string,
  owner: (v: T) => string,
) {
  const prev = map.get(key);
  if (prev !== undefined) {
    throw new RegistryError(
      `duplicate ${what} '${key}' in features '${owner(prev)}' and '${owner(value)}'`,
    );
  }
  map.set(key, value);
}

/** Builds the lookup maps; throws `RegistryError` on any clash or missing dependency. */
export function buildRegistry(features: Feature[]): Registry {
  const ids = new Set<string>();
  for (const f of features) {
    if (ids.has(f.id)) throw new RegistryError(`duplicate feature '${f.id}'`);
    ids.add(f.id);
  }
  const reg: Registry = {
    features,
    tools: new Map(),
    terms: new Map(),
    fields: new Map(),
    factNames: new Map(),
    migrations: [],
    stores: [],
    interceptors: [],
    routes: [],
    cli: new Map(),
    external: new Map(),
    externalParts: [],
  };
  const versions = new Map<string, string>();
  for (const f of features) {
    const feature = f.id;
    const byFeature = (v: { feature: string }) => v.feature;
    for (const dep of f.dependsOn ?? []) {
      if (!ids.has(dep)) {
        throw new RegistryError(
          `feature '${feature}' depends on missing feature '${dep}'`,
        );
      }
    }
    for (const t of f.tools ?? []) {
      claim(reg.tools, t.name, { ...t, feature }, "tool", byFeature);
      // Several tools of one feature may make one kind; another feature may not.
      if (reg.terms.get(t.kind)?.feature !== feature) {
        claim(reg.terms, t.kind, { ...t, feature }, "action kind", byFeature);
      }
    }
    if (f.external) reg.externalParts.push({ ...f.external, feature });
    for (const t of f.external?.tools ?? []) {
      claim(
        reg.external,
        t.name,
        { ...t, feature },
        "external tool",
        byFeature,
      );
    }
    for (const s of f.frontmatter ?? []) {
      claim(reg.fields, s.key, { ...s, feature }, "frontmatter key", byFeature);
    }
    for (const name of f.factNames ?? []) {
      claim(reg.factNames, name, feature, "fact name", (v) => v);
    }
    for (const c of f.cli ?? []) {
      claim(reg.cli, c.name, { ...c, feature }, "cli command", byFeature);
    }
    for (const m of f.migrations ?? []) {
      claim(
        versions,
        String(m.version),
        feature,
        "migration version",
        (v) => v,
      );
      reg.migrations.push({ ...m, feature });
    }
    if (f.stores) reg.stores.push({ feature, build: f.stores });
    reg.interceptors.push(...(f.interceptors ?? []));
    if (f.routes) reg.routes.push({ feature, mount: f.routes });
  }
  reg.migrations.sort((a, b) => a.version - b.version);
  return reg;
}

let built: Registry | undefined;

/**
 * The registry of `FEATURES`, built on first use rather than at module load:
 * features import core modules that import this file, so at load time some of
 * their exports are not set yet.
 */
export const registry: Registry = new Proxy({} as Registry, {
  get(_target, key) {
    built ??= buildRegistry(FEATURES);
    return Reflect.get(built, key);
  },
});

/** The action came from a feature tool: its kind is in `registry.terms`. */
export function isFeatureAction(
  action: Action | FeatureAction,
): action is FeatureAction {
  return registry.terms.has(action.kind);
}

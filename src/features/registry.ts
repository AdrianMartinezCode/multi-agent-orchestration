import type { BaseContext, Interceptor } from "../chain/types.ts";
import type {
  CliCommand,
  Feature,
  FeatureTool,
  FieldSpec,
  Migration,
} from "./types.ts";

/** Every feature, in load order (ADR 0128). Core code reads only this file's exports. */
export const FEATURES: Feature[] = [];

/** A clash between features, found when the registry loads. */
export class RegistryError extends Error {
  override name = "RegistryError";
}

export type Registry = {
  features: Feature[];
  tools: Map<string, FeatureTool & { feature: string }>;
  fields: Map<string, FieldSpec & { feature: string }>;
  factNames: Map<string, string>;
  migrations: (Migration & { feature: string })[];
  /** Typed against the base context, so they run on every path. */
  interceptors: Interceptor<BaseContext>[];
  routes: { feature: string; mount: NonNullable<Feature["routes"]> }[];
  cli: Map<string, CliCommand & { feature: string }>;
  external: Map<string, FeatureTool & { feature: string }>;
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
    fields: new Map(),
    factNames: new Map(),
    migrations: [],
    interceptors: [],
    routes: [],
    cli: new Map(),
    external: new Map(),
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
    }
    for (const t of f.external ?? []) {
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
    reg.interceptors.push(...(f.interceptors ?? []));
    if (f.routes) reg.routes.push({ feature, mount: f.routes });
  }
  reg.migrations.sort((a, b) => a.version - b.version);
  return reg;
}

export const registry: Registry = buildRegistry(FEATURES);

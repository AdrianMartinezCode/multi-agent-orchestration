// The second lookup (ADR 0142): the adapter slots of the features. Called only
// by `adapters/http`, `adapters/sqlite`, `adapters/cli` and `main`; core never
// imports it. The core lookups are in `registry.ts`.
import type { CliCommand, FullFeature, Migration } from "./adapter-types.ts";
import { FEATURES } from "./list.ts";
import { claim } from "./registry.ts";

export type AdapterRegistry = {
  /** Schema steps of every feature, sorted by version. */
  migrations: (Migration & { feature: string })[];
  /** Each feature's store factory, in load order. */
  stores: {
    feature: string;
    build: NonNullable<FullFeature["stores"]>;
  }[];
  routes: { feature: string; mount: NonNullable<FullFeature["routes"]> }[];
  cli: Map<string, CliCommand & { feature: string }>;
  /** The start hooks, in load order. */
  starts: { feature: string; run: NonNullable<FullFeature["onStart"]> }[];
};

/** Builds the adapter lookups; throws `RegistryError` on a clash. */
export function buildAdapterRegistry(features: FullFeature[]): AdapterRegistry {
  const reg: AdapterRegistry = {
    migrations: [],
    stores: [],
    routes: [],
    cli: new Map(),
    starts: [],
  };
  const versions = new Map<string, string>();
  for (const f of features) {
    const feature = f.id;
    const byFeature = (v: { feature: string }) => v.feature;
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
    if (f.routes) reg.routes.push({ feature, mount: f.routes });
    if (f.onStart) reg.starts.push({ feature, run: f.onStart });
  }
  reg.migrations.sort((a, b) => a.version - b.version);
  return reg;
}

let built: AdapterRegistry | undefined;

/** The adapter registry of `FEATURES`, built on first use like `registry`. */
export const adapterRegistry: AdapterRegistry = new Proxy(
  {} as AdapterRegistry,
  {
    get(_target, key) {
      built ??= buildAdapterRegistry(FEATURES);
      return Reflect.get(built, key);
    },
  },
);

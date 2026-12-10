import { describe, expect, it } from "vitest";
import {
  buildRegistry,
  FEATURES,
  RegistryError,
  registry,
} from "../../src/features/registry.ts";
import {
  defineFeature,
  type Feature,
  type FeatureTool,
} from "../../src/features/types.ts";

const tool = (name: string): FeatureTool => ({
  name,
  description: name,
  inputSchema: {},
  toAction: () => ({ error: "unused" }),
  execute: () => "",
});
const up = () => {};

describe("registry", () => {
  it("is empty in phase 1a", () => {
    expect(FEATURES).toEqual([]);
    expect(registry.tools.size).toBe(0);
    expect(registry.interceptors).toEqual([]);
  });

  it("sorts migrations by version", () => {
    const reg = buildRegistry([
      defineFeature({ id: "a", migrations: [{ version: 19, up }] }),
      defineFeature({ id: "b", migrations: [{ version: 18, up }] }),
    ]);
    expect(reg.migrations.map((m) => [m.version, m.feature])).toEqual([
      [18, "b"],
      [19, "a"],
    ]);
  });

  it.each([
    ["tool", { tools: [tool("give_feedback")] }, /give_feedback/],
    [
      "field",
      { frontmatter: [{ key: "handles_x", type: "boolean" }] },
      /handles_x/,
    ],
    ["migration", { migrations: [{ version: 18, up }] }, /18/],
    ["fact", { factNames: ["handles_feedback"] }, /handles_feedback/],
  ] as [string, Partial<Feature>, RegExp][])(
    "throws on a duplicate %s",
    (_what, part, name) => {
      const build = () =>
        buildRegistry([
          defineFeature({ id: "a", ...part }),
          defineFeature({ id: "b", ...part }),
        ]);
      expect(build).toThrow(RegistryError);
      expect(build).toThrow(name);
    },
  );

  it("throws on a missing dependsOn", () => {
    const build = () =>
      buildRegistry([defineFeature({ id: "plans", dependsOn: ["tasks"] })]);
    expect(build).toThrow(RegistryError);
    expect(build).toThrow(/tasks/);
    try {
      build();
    } catch (e) {
      expect((e as Error).name).toBe("RegistryError");
    }
  });
});

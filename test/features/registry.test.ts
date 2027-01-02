import { describe, expect, it, onTestFinished } from "vitest";
import { RegistryToolOfferReader } from "../../src/adapters/out/registry/registry-tool-offer.reader.ts";
import { CORE_STEPS } from "../../src/core/engine/tool-call/core-steps.ts";
import type { ChainState } from "../../src/core/engine/tool-call/interceptor.ts";
import {
  adapterRegistry,
  buildAdapterRegistry,
} from "../../src/features/adapter-registry.ts";
import {
  defineFeature,
  type FullFeature,
} from "../../src/features/adapter-types.ts";
import {
  buildRegistry,
  installRegistry,
  isFeatureAction,
  RegistryError,
  registry,
} from "../../src/features/registry.ts";
import type {
  Feature,
  FeatureAction,
  FeatureRepositories,
  FeatureTool,
} from "../../src/features/types.ts";
import { FEATURES } from "../../src/main/feature-list.ts";

const tool = (name: string, kind = name): FeatureTool => ({
  name,
  kind,
  description: name,
  inputSchema: {},
  toAction: () => ({ error: "unused" }),
  term: () => [kind],
  execute: () => "",
});
const external = (name: string) => ({
  tools: [{ name, description: name, inputSchema: {}, call: async () => ({}) }],
});
const cli = (name: string) => ({ name, usage: name, run: () => {} });
const up = () => {};

describe("RegistryToolOfferReader", () => {
  it("answers a tool's offeredIn, and true for a name without one", () => {
    const asked: unknown[] = [];
    const gated: FeatureTool = {
      ...tool("gated"),
      offeredIn: (repositories, turn) => {
        asked.push([repositories, turn]);
        return turn.thread === "yes";
      },
    };
    installRegistry([{ id: "probe", tools: [gated, tool("plain")] }]);
    onTestFinished(() => installRegistry(FEATURES));
    // Passed through as it is: the fake tool reads none of it.
    const repositories = {} as FeatureRepositories;
    const reader = new RegistryToolOfferReader(repositories);
    const no = { agent: "lead", thread: "no" };

    expect(reader.isOffered("gated", no)).toBe(false);
    expect(reader.isOffered("gated", { agent: "lead", thread: "yes" })).toBe(
      true,
    );
    expect(asked[0]).toEqual([repositories, no]);
    expect(reader.isOffered("plain", no)).toBe(true);
    expect(reader.isOffered("send_message", no)).toBe(true);
    expect(reader.isOffered("nothing_of_the_kind", no)).toBe(true);
  });
});

describe("registry", () => {
  it("holds the tasks, workflows, plans, memory, feedback, questions, approvals, plugins, evals, channels and skills features", () => {
    expect(FEATURES.map((f) => f.id)).toEqual([
      "tasks",
      "workflows",
      "plans",
      "memory",
      "feedback",
      "questions",
      "approvals",
      "plugins",
      "evals",
      "channels",
      "skills",
    ]);
    expect([...registry.tools.keys()]).toEqual([
      "create_task",
      "update_task",
      "reply_task",
      "cancel_task",
      "get_task",
      "list_tasks",
      "workflow",
      "finish_node",
      "remember",
      "recall",
      "forget",
      "get_feedback",
      "list_feedback",
      "amend_memory",
      "resolve_feedback",
      "give_feedback",
      "ask_human",
      "plugin_format",
      "scaffold_plugin",
      "validate_plugin",
      "register_plugin",
      "land_plugin",
      "list_plugins",
      // The suite runner's command check; offered to no agent (ADR 0162).
      "eval_check",
      "get_eval_item",
      // The evals team's tools, offered to agents with runs_evals (E4).
      "record_finding",
      "list_findings",
      "get_scorecard",
      "list_eval_runs",
      "get_eval_run",
      "get_task_trace",
      "sample_tasks",
      "list_label_queue",
      "list_reports",
      "close_report",
      "get_calibration",
      "get_self_measures",
      "conclude_run",
      "propose_change",
      "run_eval",
      "cancel_eval_run",
      "report_behaviour",
      "get_label_item",
      "submit_label",
    ]);
    expect(registry.interceptors).toMatchObject([
      { id: "feedback:note-review", stage: "gate" },
    ]);
  });

  it("offers agents no tool that answers or confirms a question (ADR 0144)", () => {
    for (const t of registry.tools.values()) {
      expect([t.name, t.kind]).not.toContain("answer_question");
      expect(t.name).not.toContain("confirm");
    }
    expect(registry.terms.has("answer_question")).toBe(false);
    expect(
      registry.externalParts.flatMap((p) => p.tools.map((t) => t.name)),
    ).toContain("answer_question");
  });

  it("sorts migrations by version", () => {
    const reg = buildAdapterRegistry([
      defineFeature({ id: "a", migrations: [{ version: 19, up }] }),
      defineFeature({ id: "b", migrations: [{ version: 18, up }] }),
    ]);
    expect(reg.migrations.map((m) => [m.version, m.feature])).toEqual([
      [18, "b"],
      [19, "a"],
    ]);
  });

  it("collects each feature's onStart hook once", () => {
    const onStart = () => {};
    const reg = buildAdapterRegistry([
      defineFeature({ id: "a", onStart }),
      defineFeature({ id: "b" }),
    ]);
    expect(reg.starts).toEqual([{ feature: "a", run: onStart }]);
  });

  it("reads the adapter slots of the real features through the second lookup", () => {
    expect(adapterRegistry.migrations.map((m) => m.feature).sort()).toEqual(
      FEATURES.flatMap((f) => (f.migrations ?? []).map(() => f.id)).sort(),
    );
    expect(adapterRegistry.stores.map((s) => s.feature)).toEqual([
      "workflows",
      "plans",
      "memory",
      "feedback",
      "evals",
      "channels",
      "skills",
    ]);
    expect(adapterRegistry.routes.length).toBeGreaterThan(0);
    expect(adapterRegistry.cli.size).toBeGreaterThan(0);
  });

  it.each([
    ["tool", { tools: [tool("give_feedback")] }, /give_feedback/],
    [
      "field",
      { frontmatter: [{ key: "handles_x", type: "boolean" }] },
      /handles_x/,
    ],
    ["fact", { factNames: ["handles_feedback"] }, /handles_feedback/],
    ["external tool", { external: external("give_feedback") }, /give_f/],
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

  it.each([
    ["migration", { migrations: [{ version: 18, up }] }, /18/],
    ["cli command", { cli: [cli("feedback")] }, /feedback/],
  ] as [string, Partial<FullFeature>, RegExp][])(
    "throws on a duplicate adapter %s",
    (_what, part, name) => {
      const build = () =>
        buildAdapterRegistry([
          defineFeature({ id: "a", ...part }),
          defineFeature({ id: "b", ...part }),
        ]);
      expect(build).toThrow(RegistryError);
      expect(build).toThrow(name);
    },
  );

  it("throws on an action kind two features' tools make", () => {
    const build = () =>
      buildRegistry([
        defineFeature({ id: "a", tools: [tool("give", "feedback")] }),
        defineFeature({ id: "b", tools: [tool("take", "feedback")] }),
      ]);
    expect(build).toThrow(RegistryError);
    expect(build).toThrow(/action kind 'feedback'/);
  });

  it("maps a tool by call name and by action kind", () => {
    const reg = buildRegistry([
      defineFeature({ id: "a", tools: [tool("give_feedback", "feedback")] }),
    ]);
    expect(reg.tools.get("give_feedback")?.feature).toBe("a");
    expect(reg.terms.get("feedback")?.name).toBe("give_feedback");
  });

  it("knows the feedback feature's actions, and no core action", () => {
    const action = { kind: "feedback", op: "list", args: {} };
    expect(isFeatureAction(action as unknown as FeatureAction)).toBe(true);
    expect(isFeatureAction({ kind: "turn" })).toBe(false);
  });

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

  it("puts the team a prepare returns in the chain state, not the action, and hands the state to execute", async () => {
    const seen: unknown[] = [];
    const fake: FeatureTool = {
      ...tool("fake_team_tool"),
      prepare: (action) => ({
        action: { ...action, to: "lead" } as FeatureAction,
        team: "dev",
      }),
      execute: (_action, _ctx, _decision, state) => {
        seen.push(state.team);
        return "done";
      },
    };
    registry.tools.set(fake.name, { ...fake, feature: "test" });
    registry.terms.set(fake.kind, { ...fake, feature: "test" });
    try {
      const guards = CORE_STEPS.find((s) => s.stage === "guards");
      const execute = CORE_STEPS.find((s) => s.stage === "execute");
      const state = {
        call: { name: fake.name, args: {} },
        ctx: { effects: { push: () => {} }, approvals: {} },
        action: { kind: fake.kind },
        result: { decision: "allow", rule: "r" },
      } as unknown as ChainState;
      await guards?.run(state, async () => {});
      expect(state.team).toBe("dev");
      expect(state.action).toEqual({ kind: fake.kind, to: "lead" });
      await execute?.run(state, async () => {});
      expect(seen).toEqual(["dev"]);
      expect(state.outcome?.content).toBe("done");
    } finally {
      registry.tools.delete(fake.name);
      registry.terms.delete(fake.kind);
    }
  });
});

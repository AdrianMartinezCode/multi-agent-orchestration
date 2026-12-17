// The tracer's answer for every case of the golden (test/rules-golden.json,
// the cases of test/rules-golden-cases.ts) equals the golden answer and the
// plain gate's, and its five steps end on it. A trace that disagreed with the
// plain answer is dropped by the gate, so having one is the proof.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import type { AgentSpec } from "../src/core/domain/types.ts";
import { AGENTS, casesFor, specs } from "./rules-golden-cases.ts";
import { tracedGate, traceOf } from "./trace-gate.ts";

vi.mock("../src/adapters/definitions/agents.ts", async (importOriginal) => {
  const real =
    await importOriginal<
      typeof import("../src/adapters/definitions/agents.ts")
    >();
  const cache = new Map<string, AgentSpec[]>();
  return {
    ...real,
    loadSpecs: (root: string, memoryRoot?: string) => {
      const key = `${root}\n${memoryRoot ?? ""}`;
      let loaded = cache.get(key);
      if (!loaded) {
        loaded = real.loadSpecs(root, memoryRoot);
        cache.set(key, loaded);
      }
      return loaded;
    },
  };
});

const golden: Record<string, Record<string, string>> = JSON.parse(
  readFileSync(join(import.meta.dirname, "rules-golden.json"), "utf8"),
);

let grant = false;
const { gate } = tracedGate(AGENTS, { granted: () => grant });

afterEach(() => {
  grant = false;
});

describe("the tracer over every golden case", () => {
  it.each(specs.map((s) => [s.id, s] as const))(
    "%s",
    async (id, spec) => {
      const stderr = vi.spyOn(process.stderr, "write");
      const wrong: string[] = [];
      for (const [label, make] of casesFor(id)) {
        const { granted = false, ...made } = make(spec);
        grant = granted;
        const result = await gate({
          agent: id,
          action: { kind: "turn" },
          spec,
          ...made,
        });
        const answer = `${result.decision} ${result.rule}`;
        const trace = traceOf(result);
        const last = trace.steps.at(-1);
        const changed = trace.steps.filter((s) => s.changed).at(-1);
        const layer = changed?.step ?? "decide_rule";
        if (
          answer !== golden[id]?.[label] ||
          trace.steps.length !== 5 ||
          `${last?.out.decision} ${last?.out.rule}` !== answer ||
          layer !== result.detail?.layer
        ) {
          wrong.push(
            `${label}: ${answer} / ${layer} / ${result.detail?.layer}`,
          );
        }
      }
      const logged = stderr.mock.calls.filter((c) =>
        /gate: trace_/.test(String(c[0])),
      );
      stderr.mockRestore();
      expect(logged).toEqual([]);
      expect(wrong).toEqual([]);
    },
    300_000,
  );
});

describe("the golden file", () => {
  it("has every agent the cases run for", () => {
    for (const s of specs) expect(golden[s.id], s.id).toBeDefined();
  });
});

// What the tracer logs about order and variables: every port carries its place
// in the run's event sequence, and every unbound variable has its own name.
import { describe, expect, it } from "vitest";
import type { Action } from "../src/core/domain/types.ts";
import { ruleFixture } from "./rule-fixture.ts";
import { nodes } from "./trace-gate.ts";

const bash = (command: string): Action => ({
  kind: "tool",
  tool: "Bash",
  input: { command },
});

describe("the order of the ports", () => {
  const fx = ruleFixture();

  it("numbers each port in the order the run logged it, a call before its children and the exit after", async () => {
    const { trace } = await fx.traced("builder", bash("git status"));
    const all = nodes(trace);
    for (const n of all)
      expect(n.at?.length, `node ${n.id}`).toBe(n.ports.length);
    const events = all
      .flatMap((n) =>
        (n.at ?? []).map((at, i) => ({ n, at, port: n.ports[i] })),
      )
      .sort((a, b) => a.at - b.at);
    expect(events[0]).toMatchObject({ port: "call" });
    expect(events[0]?.n.id).toBe(trace.root.id);
    expect(events.at(-1)?.n.id).toBe(trace.root.id);
    expect(events.at(-1)?.port).toBe("exit");
    for (const n of all) {
      for (const c of n.children) {
        expect(c.at?.[0] ?? 0, `${c.id} after ${n.id}`).toBeGreaterThan(
          n.at?.[0] ?? 0,
        );
        expect(Math.max(...(c.at ?? [0]))).toBeLessThan(
          Math.max(...(n.at ?? [0])),
        );
      }
    }
  });
});

describe("the names of unbound variables", () => {
  const fx = ruleFixture();

  it("gives each distinct variable its own name, in the goal and its bindings", async () => {
    const { trace } = await fx.traced("builder", bash("git status"));
    const names = (text: string) => text.match(/\b_G\d+\b/g) ?? [];
    const rootVars = names(trace.root.goal);
    expect(rootVars.length).toBeGreaterThanOrEqual(2);
    expect(new Set(rootVars).size).toBe(rootVars.length);
    expect(trace.root.goal).not.toMatch(/[(,]A[,)]/);
    const all = nodes(trace);
    const bound = all
      .flatMap((n) => n.bindings ?? [])
      .filter((b) => /^_G\d+$/.test(b.value));
    expect(bound.length).toBeGreaterThan(0);
    const seen = new Set(all.flatMap((n) => names(n.goal)));
    expect(seen.size).toBeGreaterThan(rootVars.length);
  });
});

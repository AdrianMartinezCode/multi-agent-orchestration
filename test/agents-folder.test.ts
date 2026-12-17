// The checklist in docs/guides/adding-an-agent.md, run over the real
// `agents/` folder (ADR 0074). The server leaves a broken agent out without
// failing, so a mistake in a new agent would otherwise go unnoticed.
import { readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { loadAgents } from "../src/adapters/definitions/agents.ts";
import { loadWorkflow } from "../src/adapters/definitions/workflows.ts";
import { systemMessage } from "../src/core/app/context.ts";
import type { AgentSpec } from "../src/core/domain/types.ts";
import { renderRouter } from "../src/core/domain/workflows/router.ts";
import { prolog } from "./prolog.ts";

const ROOT = join(import.meta.dirname, "..");
const agents = loadAgents(join(ROOT, "agents"));

describe("agents/", () => {
  it("has agents", () => {
    expect(agents.length).toBeGreaterThan(0);
  });

  it.each(agents.map((a) => [a.id, a] as const))("%s loads", (_id, agent) => {
    expect(() => agent.load()).not.toThrow();
  });

  it.each(agents.map((a) => [a.id, a] as const))(
    "%s loads its rules/*.pl, if any (ADR 0083)",
    async (id, agent) => {
      const { gate } = prolog(join(ROOT, "agents"));
      const spec = agent.load();
      const result = await gate({ agent: id, action: { kind: "turn" }, spec });
      expect(result.rule).not.toBe("rules_error/0");
    },
  );

  it.each(agents.map((a) => [a.id, a] as const))(
    "%s loads its agent.ts, if any (ADR 0082)",
    async (_id, agent) => {
      await expect(agent.loadWithCode()).resolves.toBeDefined();
    },
  );

  const specs: AgentSpec[] = agents.flatMap((a) => {
    try {
      return [a.load()];
    } catch {
      return [];
    }
  });
  const ids = new Set(specs.map((s) => s.id));

  it("every workflow folder loads, and the lead's prompt names dev-change (ADR 0108)", () => {
    const shared = join(ROOT, "workflows");
    const names = readdirSync(shared, { withFileTypes: true })
      .filter((e) => e.isDirectory())
      .map((e) => e.name);
    expect(names).toContain("dev-change");
    for (const name of names) {
      expect(() =>
        loadWorkflow(join(shared, name), 1, join(ROOT, "agents")),
      ).not.toThrow();
    }
    const lead = specs.find((s) => s.id === "lead");
    expect(lead && systemMessage(lead)).toContain("- `dev-change`: ");
  });

  it("ops's server-health runbook loads, routes by group, and ops's prompt names it", () => {
    const wf = loadWorkflow(
      join(ROOT, "agents/ops/workflows/server-health"),
      1,
      join(ROOT, "agents"),
    );
    const router = renderRouter(wf, "server-health");
    expect(router).toContain("## checks");
    expect(router).toContain("## protocols");
    expect(router).not.toContain("## Files");
    expect(router).not.toContain("## Sub-workflows");
    expect(router.indexOf("- checks/server.md — ")).toBeGreaterThan(-1);
    expect(router.indexOf("- checks/server.md — ")).toBeLessThan(
      router.indexOf("- checks/worktrees.md — "),
    );
    const ops = specs.find((s) => s.id === "ops");
    expect(ops && systemMessage(ops)).toContain("- `server-health`: ");
  });

  describe.each(specs.map((s) => [s.id, s] as const))("%s", (_id, spec) => {
    it("has a lowercase folder name usable as a Prolog atom", () => {
      expect(spec.id).toMatch(/^[a-z][a-z0-9_-]*$/);
    });

    it("has a one-line description", () => {
      expect(spec.description?.trim()).toBeTruthy();
      expect(spec.description).not.toContain("\n");
    });

    it("describes what it returns and when to use it, briefly (ADR 0076)", () => {
      expect(spec.description?.length ?? 0).toBeLessThanOrEqual(300);
      expect(spec.description).toMatch(/\bUse (when|before|after|to)\b/);
    });

    it("has a system prompt", () => {
      expect(spec.systemPrompt.trim()).not.toBe("");
    });

    it("has a short SOUL.md with voice and stance, not procedure (ADR 0098)", () => {
      expect(spec.soul, "agents/<id>/SOUL.md").toBeTruthy();
      expect(spec.soul?.length ?? 0).toBeLessThanOrEqual(1200);
      expect(spec.soul).toMatch(/^# Soul: /);
      expect(spec.soul).toContain("**Stance.**");
      expect(spec.soul).toContain("**Voice.**");
      expect(spec.soul).not.toMatch(/^\d+\. /m);
    });

    it("messages only agents that exist, never itself", () => {
      for (const to of spec.canMessage) {
        expect(ids, `can_message: ${to}`).toContain(to);
        expect(to).not.toBe(spec.id);
      }
    });

    it("accepts tasks only from callers that can exist", () => {
      for (const from of spec.acceptsTasksFrom ?? []) {
        const known =
          from === "*" ||
          from === "human" ||
          from.startsWith("external:") ||
          ids.has(from);
        expect(known, `accepts_tasks_from: ${from}`).toBe(true);
      }
    });

    it("keeps Claude-only fields on Claude agents", () => {
      if (spec.route === "claude-code") return;
      expect(spec.bash).toEqual([]);
      expect(spec.web).toBe(false);
      expect(spec.subagents ?? false).toBe(false);
      expect(spec.effort).toBeUndefined();
      expect(spec.runner).toBe("native");
    });

    it("does not read the human's Claude notes, or only with read (ADR 0151)", () => {
      const { claudeMemory } = spec as { claudeMemory?: string };
      expect(claudeMemory === undefined || claudeMemory === "read").toBe(true);
      expect(claudeMemory).toBeUndefined();
    });

    it("lists Bash prefixes without shell syntax", () => {
      for (const prefix of spec.bash) {
        expect(prefix, `bash: ${prefix}`).not.toMatch(/[;&|`<>]|\$\(/);
      }
    });
  });
});

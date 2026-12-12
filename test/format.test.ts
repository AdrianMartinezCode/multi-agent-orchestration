import { describe, expect, it } from "vitest";
import { formatLogRow } from "../src/adapters/cli/format.ts";
import type { AuditEntry } from "../src/ports/store/store.ts";

const row = (entry: Omit<AuditEntry, "agent">) => ({
  type: "audit" as const,
  at: "2026-12-01T10:00:00.000Z",
  entry: { agent: "coder", ...entry },
});

/** The line without its local-time prefix. */
const line = (entry: Omit<AuditEntry, "agent">) =>
  formatLogRow(row(entry))?.slice(10);

describe("formatLogRow for Claude Code tool calls", () => {
  it("shows a denied Bash command with its rule and the command", () => {
    expect(
      line({
        action: "tool:Bash",
        args: { command: "git push" },
        decision: "deny",
        rule: "bash_allowed/2",
      }),
    ).toBe('coder   ✗ Bash     denied by bash_allowed "git push"');
  });

  it("shows an allowed edit with its path", () => {
    expect(
      line({
        action: "tool:Edit",
        args: { file_path: "src/a.ts", old_string: "a", new_string: "b" },
        decision: "allow",
        rule: "edit_in_workspace/2",
      }),
    ).toBe('coder   ✓ Edit     "src/a.ts"');
  });
});

describe("formatLogRow for limits", () => {
  it("shows a denied turn with its rule", () => {
    expect(
      line({
        action: "turn",
        args: {},
        decision: "deny",
        rule: "turn_limit/1",
      }),
    ).toBe("coder   ✗ turn     denied by turn_limit");
  });
});

describe("formatLogRow for questions (ADR 0055)", () => {
  it("shows a question to the human", () => {
    expect(
      line({
        action: "ask_human",
        args: { question: "Ship it?", options: ["Yes", "No"] },
        decision: "allow",
        rule: "ask_human_any/0",
      }),
    ).toBe('coder   ? human    "Ship it?"');
  });
});

describe("formatLogRow for messages addressed to a team (ADR 0096)", () => {
  it("shows the team and its lead as the target", () => {
    const message = {
      id: "m1",
      thread: "t1",
      from: "human",
      to: "lead",
      team: "dev",
      kind: "tell" as const,
      body: "ship it",
      hops: 0,
      createdAt: "2026-12-01T10:00:00.000Z",
      status: "done" as const,
      attempts: 1,
    };
    const out = formatLogRow({
      type: "message",
      at: "2026-12-01T10:00:00.000Z",
      message,
    });
    expect(out).toContain('human   → team:dev (lead)  "ship it"');
  });
});

describe("formatLogRow for memory (ADR 0125)", () => {
  const memory = (action: string, args: Record<string, unknown>) =>
    line({ action, args, decision: "allow", rule: "memory_own/0" });

  it("shows a remember with its scope and topic", () => {
    expect(
      memory("remember", { scope: "role", topic: "testing", note: "n" }),
    ).toContain("saved to role memory · testing");
  });

  it("shows a recall with its scope and topic", () => {
    expect(
      memory("recall", { scope: "project", topic: "audio-pipeline" }),
    ).toContain("read project memory · audio-pipeline");
  });

  it("shows a forget with its scope and topic", () => {
    expect(
      memory("forget", { scope: "role", topic: "testing", note: "n" }),
    ).toContain("removed a note from role memory · testing");
  });
});

describe("formatLogRow for tasks", () => {
  it("names a denied task by the agent it was for, not as memory", () => {
    expect(
      line({
        action: "create_task",
        args: { agent: "builder", input: "probe" },
        decision: "deny",
        rule: "scout:no_delegation",
      }),
    ).toBe("coder   ✗ task→builder  denied by scout:no_delegation");
  });

  it("names other task actions by their action", () => {
    expect(
      line({
        action: "cancel_task",
        args: { taskId: "t_1" },
        decision: "deny",
        rule: "default_deny/0",
      }),
    ).toBe("coder   ✗ cancel_task  denied by default_deny");
  });
});

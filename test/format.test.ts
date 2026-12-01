import { describe, expect, it } from "vitest";
import { formatLogRow } from "../src/cli/format.ts";
import type { AuditEntry } from "../src/store.ts";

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

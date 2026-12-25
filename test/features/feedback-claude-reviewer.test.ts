// The note reviewer on the `claude` CLI (ADR 0184): the adapter that calls it
// through an injected runner (adapters/claude-reviewer.ts). No real `claude` is
// ever run.
import fs from "node:fs";
import { describe, expect, it } from "vitest";
import type { Runner } from "../../src/features/feedback/adapters/claude-reader.ts";
import {
  createClaudeReviewer,
  REVIEW_BUDGET_USD,
  REVIEW_MODEL,
  REVIEW_TIMEOUT_MS,
} from "../../src/features/feedback/adapters/claude-reviewer.ts";
import {
  buildReviewPrompt,
  type NoteReviewInput,
  REVIEW_RUBRIC,
} from "../../src/features/feedback/app/note-review.ts";

const input: NoteReviewInput = {
  systemPrompt: "You write release notes.",
  note: {
    op: "remember",
    scope: "role",
    topic: "changelog",
    text: "keep the changelog short",
  },
  feedback: {
    rating: "mixed",
    categories: ["quality"],
    givenBy: "human",
    source: "user",
  },
  task: { state: "completed", input: "Write the notes", result: "Written" },
  memory: "",
};

const answer = (over: Record<string, unknown> = {}): string =>
  JSON.stringify({ verdict: "accept", reason: "a sound note", ...over });

const envelope = (over: Record<string, unknown> = {}): string =>
  JSON.stringify({ result: answer(), total_cost_usd: 0.02, ...over });

/** A runner that records its calls and answers with an envelope. */
function fakeRunner(stdout = envelope()) {
  const calls: {
    file: string;
    args: string[];
    opts: { cwd: string; env: NodeJS.ProcessEnv; timeout: number };
  }[] = [];
  const run: Runner = async (file, args, opts) => {
    calls.push({ file, args, opts });
    return { stdout };
  };
  return { run, calls };
}

const review = (stdout: string) =>
  createClaudeReviewer(fakeRunner(stdout).run, {}).review(input);

describe("createClaudeReviewer: the call", () => {
  it("runs claude once with a locked-down argument list", async () => {
    const { run, calls } = fakeRunner();
    await createClaudeReviewer(run, {}).review(input);
    expect(REVIEW_MODEL).toBe("sonnet");
    expect(REVIEW_BUDGET_USD).toBe(0.1);
    expect(calls).toHaveLength(1);
    expect(calls[0]?.file).toBe("claude");
    expect(calls[0]?.args).toEqual([
      "-p",
      buildReviewPrompt(input),
      "--model",
      "sonnet",
      "--effort",
      "low",
      "--max-budget-usd",
      "0.1",
      "--tools",
      "",
      "--system-prompt",
      `${input.systemPrompt}\n\n${REVIEW_RUBRIC}`,
      "--setting-sources",
      "",
      "--strict-mcp-config",
      "--no-session-persistence",
      "--output-format",
      "json",
    ]);
  });

  it("allows the call 45 seconds", async () => {
    const { run, calls } = fakeRunner();
    await createClaudeReviewer(run, {}).review(input);
    expect(REVIEW_TIMEOUT_MS).toBe(45_000);
    expect(calls[0]?.opts.timeout).toBe(45_000);
  });

  it("drops the session and agentbus variables and keeps PATH", async () => {
    const { run, calls } = fakeRunner();
    await createClaudeReviewer(run, {
      CLAUDE_CODE_SESSION_ID: "s_1",
      CLAUDECODE: "1",
      AGENTBUS_TOKEN: "secret",
      AGENTBUS_URL: "http://127.0.0.1:1",
      PATH: "/usr/bin:/bin",
    }).review(input);
    expect(calls[0]?.opts.env).toEqual({ PATH: "/usr/bin:/bin" });
  });

  it("runs in an empty directory that is removed afterwards", async () => {
    let seen: string[] | null = null;
    let cwd = "";
    const run: Runner = async (_file, _args, opts) => {
      cwd = opts.cwd;
      seen = fs.readdirSync(opts.cwd);
      return { stdout: envelope() };
    };
    await createClaudeReviewer(run, {}).review(input);
    expect(seen).toEqual([]);
    expect(fs.existsSync(cwd)).toBe(false);
  });

  it("removes the directory after a failed call", async () => {
    let cwd = "";
    let existed = false;
    const run: Runner = async (_file, _args, opts) => {
      cwd = opts.cwd;
      existed = fs.existsSync(cwd);
      fs.writeFileSync(`${cwd}/left-over`, "x");
      throw new Error("boom");
    };
    await createClaudeReviewer(run, {}).review(input);
    expect(existed).toBe(true);
    expect(fs.existsSync(cwd)).toBe(false);
  });
});

describe("createClaudeReviewer: the answer", () => {
  for (const verdict of ["accept", "reject", "unsure"]) {
    it(`returns the verdict ${verdict} with reason, model and cost`, async () => {
      const got = await review(envelope({ result: answer({ verdict }) }));
      expect(got).toEqual({
        verdict,
        reason: "a sound note",
        model: "sonnet",
        costUsd: 0.02,
      });
    });
  }

  it("returns a null cost when the envelope has none", async () => {
    const got = await review(JSON.stringify({ result: answer() }));
    expect(got).toMatchObject({ verdict: "accept", costUsd: null });
  });

  const errors: [string, Record<string, unknown>][] = [
    ["the call times out", { killed: true }],
    ["the exit code is not zero", { code: 1 }],
    ["claude is not installed", { code: "ENOENT" }],
  ];
  for (const [name, props] of errors) {
    it(`fails without the error message when ${name}`, async () => {
      // execFile's message holds the whole command line, prompt included.
      const run: Runner = async () => {
        throw Object.assign(
          new Error("Command failed: claude -p SECRET-PROMPT"),
          props,
        );
      };
      const got = await createClaudeReviewer(run, {}).review(input);
      expect(got).toMatchObject({
        verdict: "failed",
        model: "sonnet",
        costUsd: null,
      });
      expect(got.reason.trim()).not.toBe("");
      expect(got.reason).not.toContain("SECRET-PROMPT");
      expect(got.reason).not.toContain("Command failed");
    });
  }

  const bad: [string, string, number | null][] = [
    ["stdout is not JSON", "not json at all", null],
    ["stdout is not an object", "null", null],
    ["the result is missing", envelope({ result: undefined }), 0.02],
    ["the CLI reports an error", envelope({ is_error: true }), 0.02],
    ["the answer is bad", envelope({ result: "sure, accept" }), 0.02],
  ];
  for (const [name, stdout, costUsd] of bad) {
    it(`fails when ${name}`, async () => {
      const got = await review(stdout);
      expect(got).toMatchObject({
        verdict: "failed",
        model: "sonnet",
        costUsd,
      });
      expect(got.reason.trim()).not.toBe("");
    });
  }
});

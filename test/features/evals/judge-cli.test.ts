// `pnpm cli evals judge [--target] [--since]` (E3 spec piece 5), through its
// command function with a fake service: the CLI itself is not run.
import { describe, expect, it } from "vitest";
import { UsageError } from "../../../src/adapters/cli/commands.ts";
import { judgeCommand } from "../../../src/features/evals/adapters/cli.ts";

function run(
  args: string[],
  flags: Record<string, string | boolean> = {},
  answer: object = {
    judged: 3,
    cached: 1,
    unknown: 1,
    costUsd: 0.25,
    capped: false,
  },
) {
  const out: string[] = [];
  const err: string[] = [];
  const calls: object[] = [];
  const ctx = {
    flags,
    json: false,
    out: (s: string) => void out.push(s),
    err: (s: string) => void err.push(s),
  };
  const service = {
    judgeSample: async (o: object) => {
      calls.push(o);
      return answer;
    },
  };
  // biome-ignore lint/suspicious/noExplicitAny: a partial ctx and service
  const done = judgeCommand(ctx as any, args, service as any);
  return { done, out, err, calls };
}

describe("evals judge", () => {
  it("passes --target and --since as an ISO time and prints the counts", async () => {
    const r = run([], { target: "scout", since: "2026-12-01" });
    expect(await r.done).toBe(0);
    expect(r.calls).toEqual([
      { target: "scout", since: "2026-12-01T00:00:00.000Z" },
    ]);
    expect(r.out.join("\n")).toContain("judged 3");
    expect(r.out.join("\n")).toContain("cached 1");
    expect(r.out.join("\n")).toContain("unknown 1");
    expect(r.out.join("\n")).toContain("$0.25");
  });

  it("says when the cost cap stopped it", async () => {
    const r = run(
      [],
      {},
      { judged: 9, cached: 0, unknown: 0, costUsd: 1.1, capped: true },
    );
    await r.done;
    expect(r.out.join("\n")).toContain("capped");
  });

  it("refuses a bad --since and extra arguments", async () => {
    await expect(run([], { since: "last week" }).done).rejects.toBeInstanceOf(
      UsageError,
    );
    await expect(run(["x"]).done).rejects.toBeInstanceOf(UsageError);
  });

  it("reports an error from the service and exits 1", async () => {
    const r = run([], {}, { error: "no judge is configured" });
    expect(await r.done).toBe(1);
    expect(r.err).toEqual(["no judge is configured"]);
  });
});

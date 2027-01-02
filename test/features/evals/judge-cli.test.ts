// `pnpm cli evals judge [--target] [--since | --stale]` (E3 spec piece 5),
// through its command function with a fake service; one test runs the CLI.
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { UsageError } from "../../../src/adapters/in/cli/usage-error.ts";
import { openDatabase } from "../../../src/adapters/out/sqlite/schema.ts";
import { RefusedError } from "../../../src/core/shared/refused.error.ts";
import { EVALS_CLI } from "../../../src/features/evals/adapters/in/cli/cli.ts";
import { judgeCommand } from "../../../src/features/evals/adapters/in/cli/judge-sample.cli.ts";
import { main } from "../../../src/main/cli-main.ts";
import { AGENTS } from "../../definitions.ts";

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
  // The port, handing the fields the command set to the fake.
  const judgeSample = {
    execute: async (c: object) => {
      const set = Object.fromEntries(
        Object.entries(c).filter(([, v]) => v !== undefined),
      );
      const report = await service.judgeSample(set);
      if ("error" in report)
        throw new RefusedError(`${report.error}`, "invalid");
      return report;
    },
  };
  // biome-ignore lint/suspicious/noExplicitAny: a partial ctx and service
  const done = judgeCommand(ctx as any, args, judgeSample as any);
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
    expect(r.out.join("\n")).toContain("capped: the $5 cap of one call");
  });

  it("names the $5 cap of one call in the usage line", () => {
    expect(EVALS_CLI.usage).toContain("capped at $5 and 40 new items");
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

  it("passes --stale to the service, with --target when given", async () => {
    const all = run([], { stale: true });
    expect(await all.done).toBe(0);
    expect(all.calls).toEqual([{ stale: true }]);
    const one = run([], { stale: true, target: "scout" });
    expect(await one.done).toBe(0);
    expect(one.calls).toEqual([{ target: "scout", stale: true }]);
  });

  it("refuses --stale with --since", async () => {
    const r = run([], { stale: true, since: "2026-12-01" });
    await expect(r.done).rejects.toBeInstanceOf(UsageError);
    expect(r.calls).toEqual([]);
  });

  it("says nothing is stale when a --stale call had nothing to judge", async () => {
    const none = {
      judged: 0,
      cached: 0,
      unknown: 0,
      costUsd: 0,
      capped: false,
    };
    const r = run([], { stale: true }, none);
    expect(await r.done).toBe(0);
    expect(r.out.join("\n")).toContain("nothing is stale");
    for (const other of [
      run([], {}, none),
      run([], { stale: true }, { ...none, capped: true }),
      run([], { stale: true }, { ...none, judged: 2 }),
    ]) {
      await other.done;
      expect(other.out.join("\n")).not.toContain("nothing is stale");
    }
  });

  it("passes --max-items to the service as a number, and no maxItems without it", async () => {
    const limited = run([], { "max-items": "10" });
    expect(await limited.done).toBe(0);
    expect(limited.calls).toStrictEqual([{ maxItems: 10 }]);
    const unlimited = run([]);
    expect(await unlimited.done).toBe(0);
    expect(unlimited.calls).toStrictEqual([{}]);
  });

  it.each(["0", "2.5", "x", ""])(
    "refuses --max-items %j and does not call the service",
    async (value) => {
      const r = run([], { "max-items": value });
      await expect(r.done).rejects.toBeInstanceOf(UsageError);
      expect(r.calls).toEqual([]);
    },
  );

  it("says when the item limit stopped it", async () => {
    const report = {
      judged: 55,
      cached: 0,
      unknown: 0,
      costUsd: 0.5,
      capped: false,
      limited: true,
      created: 40,
    };
    const line =
      "stopped early: 40 new items judged, the limit of one call (--max-items); run it again for the rest";

    const limited = run([], {}, report);
    expect(await limited.done).toBe(0);
    expect(limited.out).toContain(line);

    const whole = run([], {}, { ...report, limited: false });
    await whole.done;
    expect(whole.out.join("\n")).not.toContain("stopped early");

    const both = run([], {}, { ...report, capped: true });
    await both.done;
    expect(both.out).toContain(line);
    expect(both.out.join("\n")).toContain("capped");
  });
});

describe("pnpm cli evals judge --stale", () => {
  it("is accepted on an empty database, says nothing is stale and creates no task", async () => {
    const dir = mkdtempSync(join(tmpdir(), "evals-judge-"));
    try {
      const path = join(dir, "agents.db");
      const out: string[] = [];
      const err: string[] = [];
      const code = await main(
        [
          "evals",
          "judge",
          "--stale",
          "--db",
          path,
          "--agents",
          AGENTS,
        ],
        { out: (l) => out.push(l), err: (l) => err.push(l) },
      );
      expect({ code, err }).toEqual({ code: 0, err: [] });
      expect(out.join("\n")).toContain("nothing is stale");
      const db = openDatabase(path);
      const tasks = db.prepare("SELECT COUNT(*) AS n FROM tasks").get();
      db.close();
      expect(tasks).toEqual({ n: 0 });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("accepts --max-items", async () => {
    const dir = mkdtempSync(join(tmpdir(), "evals-judge-"));
    try {
      const err: string[] = [];
      const code = await main(
        [
          "evals",
          "judge",
          "--stale",
          "--max-items",
          "10",
          "--db",
          join(dir, "agents.db"),
          "--agents",
          AGENTS,
        ],
        { out: () => {}, err: (l) => err.push(l) },
      );
      expect({ code, err }).toEqual({ code: 0, err: [] });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

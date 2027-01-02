// `pnpm cli evals scorecard` (ADR 0162 §2) on a small project: two agents, one
// team, and a few tasks seeded straight into the database.
import {
  copyFileSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { openDatabase } from "../../../src/adapters/out/sqlite/schema.ts";
import type { ScorecardsView } from "../../../src/contract/evals.ts";
import { main } from "../../../src/main/cli-main.ts";
import { DEFINITIONS } from "../../definitions.ts";

let root: string;

const put = (path: string, text: string) => {
  mkdirSync(join(path, ".."), { recursive: true });
  writeFileSync(path, text);
};

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "evals-cli-"));
  put(
    join(root, "agents", "a", "agent.md"),
    "---\nmodel: default\ncan_message: []\n---\nYou are a.\n",
  );
  put(
    join(root, "agents", "b", "agent.md"),
    "---\nmodel: default\ncan_message: []\neval_profile: nope\n---\nYou are b.\n",
  );
  put(
    join(root, "teams", "t1", "team.md"),
    "---\nname: One\ndescription: Does one thing\nlead: a\nmembers: []\n---\nCharter.\n",
  );
  for (const p of ["default", "team"]) {
    mkdirSync(join(root, "evals", "profiles"), { recursive: true });
    copyFileSync(
      join(DEFINITIONS, "evals", "profiles", `${p}.md`),
      join(root, "evals", "profiles", `${p}.md`),
    );
  }
  // The profiles name the `overall` rubric, which must have a file (ADR 0162 §5).
  mkdirSync(join(root, "evals", "rubrics"), { recursive: true });
  copyFileSync(
    join(DEFINITIONS, "evals", "rubrics", "overall.md"),
    join(root, "evals", "rubrics", "overall.md"),
  );
  const db = openDatabase(join(root, "data", "agents.db"));
  const seed = (id: string, state: string, day: number) =>
    db
      .prepare(
        `INSERT INTO tasks (id, agent, requested_by, thread, input, state, cost_usd, created_at, updated_at)
         VALUES (?, 'a', 'human', ?, 'do it', ?, 0.1, ?, ?)`,
      )
      .run(
        id,
        `th_${id}`,
        state,
        new Date(Date.UTC(2026, 11, day, 10)).toISOString(),
        new Date(Date.UTC(2026, 11, day, 10, 5)).toISOString(),
      );
  seed("t_1", "completed", 7);
  seed("t_2", "completed", 8);
  seed("t_3", "failed", 9);
  seed("t_4", "canceled", 15);
  db.close();
});

afterEach(() => rmSync(root, { recursive: true, force: true }));

async function cli(...args: string[]) {
  const out: string[] = [];
  const err: string[] = [];
  const code = await main(
    [
      ...args,
      "--db",
      join(root, "data", "agents.db"),
      "--agents",
      join(root, "agents"),
    ],
    { out: (l) => out.push(l), err: (l) => err.push(l) },
  );
  return { code, out, err };
}

describe("cli evals scorecard", () => {
  it("prints a block per target with the success rate, canceled tasks and weeks", async () => {
    const { code, out } = await cli("evals", "scorecard", "a");
    expect(code).toBe(0);
    expect(out[0]).toBe("a (profile default)");
    const text = out.join("\n");
    expect(text).toMatch(/success 2\/3 67% \[\d+-\d+%\]/);
    expect(text).toMatch(/canceled 1/);
    expect(text).toMatch(/2026-12-07 .*success 2\/3/);
    expect(text).toMatch(/2026-12-14 .*canceled 1/);
    expect(text).not.toMatch(/NaN|undefined/);
  });

  it("scores a team by the trees it ran, with the team profile", async () => {
    const { code, out } = await cli("evals", "scorecard", "team:t1");
    expect(code).toBe(0);
    expect(out[0]).toBe("team:t1 (profile team)");
  });

  it("without a target prints every agent that resolves and reports the broken profile on stderr", async () => {
    const { code, out, err } = await cli("evals", "scorecard");
    expect(code).toBe(0);
    expect(out.filter((l) => /^\S.* \(profile /.test(l))).toEqual([
      "a (profile default)",
      "team:t1 (profile team)",
    ]);
    expect(err.join("\n")).toMatch(/nope/);
  });

  it("exits 1 when the target's own profile does not resolve", async () => {
    const { code, out, err } = await cli("evals", "scorecard", "b");
    expect(code).toBe(1);
    expect(out).toEqual([]);
    expect(err.join("\n")).toMatch(/eval_profile.*nope/);
  });

  it("--since keeps the tasks created at or after it", async () => {
    const { out } = await cli(
      "evals",
      "scorecard",
      "a",
      "--since",
      "2026-12-09",
    );
    const text = out.join("\n");
    expect(text).toMatch(/success 0\/1 0%/);
    expect(text).toMatch(/tasks 2\n/);
    expect(text).not.toMatch(/success 2\/3/);
  });

  it("--json prints the view", async () => {
    const { code, out } = await cli("evals", "scorecard", "a", "--json");
    expect(code).toBe(0);
    const view = JSON.parse(out.join("\n")) as ScorecardsView;
    expect(view.bucket).toBe("week");
    expect(view.scorecards.map((c) => c.target)).toEqual(["a"]);
    expect(view.scorecards[0]?.total.success?.n).toBe(3);
  });

  it("fails with a usage error on an unknown target or a bad --since", async () => {
    expect((await cli("evals", "scorecard", "zzz")).code).toBe(1);
    expect((await cli("evals", "scorecard", "a", "--since", "soon")).code).toBe(
      2,
    );
    expect((await cli("evals", "other")).code).toBe(2);
  });
});

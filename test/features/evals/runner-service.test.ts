// The runner's real ports over the task service and the Prolog gate (ADR 0162 §4):
// a trial task as `evals:<run>`, its worktree, and a case's command through eval_check.
import { execFileSync } from "node:child_process";
import {
  mkdirSync,
  mkdtempSync,
  realpathSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { fsDefinitions } from "../../../src/adapters/definitions/definitions.ts";
import { SqliteStore } from "../../../src/adapters/sqlite/sqlite-store.ts";
import { systemIds } from "../../../src/adapters/system/ids.ts";
import {
  evalCommands,
  evalTasks,
} from "../../../src/features/evals/adapters/runner-ports.ts";
import { systemClock } from "../../clock.ts";
import { gitRepo } from "../../git.ts";
import { hostPorts } from "../../ports.ts";
import { prolog } from "../../prolog.ts";

let root: string;
let store: SqliteStore;
let agentsDir: string;
let worktreesDir: string;

function writeAgent(id: string, frontmatter: string) {
  const dir = join(agentsDir, id);
  mkdirSync(dir, { recursive: true });
  writeFileSync(
    join(dir, "agent.md"),
    `---\n${frontmatter}\n---\nYou are ${id}.\n`,
  );
}

beforeEach(() => {
  root = realpathSync(mkdtempSync(join(tmpdir(), "eval-svc-")));
  agentsDir = join(root, "agents");
  worktreesDir = join(root, "data", "worktrees");
  // `coder` lists no caller: only an eval run may hand it a task here.
  writeAgent(
    "coder",
    "route: claude-code\nmodel: sonnet\nworkspace: repos/default\naccepts_tasks_from: []\nmax_budget_usd: 2",
  );
  writeAgent(
    "verifier",
    "route: claude-code\nmodel: sonnet\nworkspace: repos/default\nbash:\n  - ls\n  - pnpm test\naccepts_tasks_from: []",
  );
  gitRepo(join(root, "repos", "default"));
  gitRepo(join(root, "repos", "other"));
  gitRepo(join(root, "data", "evals", "workspaces", "e_1", "case-1"));
  store = new SqliteStore(join(root, "agents.db"));
});

afterEach(() => {
  store.close();
  rmSync(root, { recursive: true, force: true });
});

const deps = () => ({
  clock: systemClock,
  ids: systemIds,
  store,
  definitions: fsDefinitions(agentsDir),
  workspace: hostPorts.workspace,
  ...prolog(agentsDir),
});
const trial = () => join(root, "data", "evals", "workspaces", "e_1", "case-1");

describe("evalTasks", () => {
  it("creates the trial's task as the eval run, in its folder, with the case budget", async () => {
    const tasks = evalTasks(deps(), worktreesDir);
    const made = await tasks.create({
      target: "coder",
      input: "do it",
      workspace: trial(),
      budgetUsd: 0.5,
      requestedBy: "evals:e_1",
    });
    expect("id" in made).toBe(true);
    const task = store.tasks.get((made as { id: string }).id);
    expect(task).toMatchObject({
      agent: "coder",
      requestedBy: "evals:e_1",
      workspace: trial(),
      budgetUsd: 0.5,
      state: "submitted",
    });
  });

  it("caps the budget at the agent's own", async () => {
    const tasks = evalTasks(deps(), worktreesDir);
    const made = await tasks.create({
      target: "coder",
      input: "do it",
      workspace: trial(),
      budgetUsd: 50,
      requestedBy: "evals:e_1",
    });
    expect(store.tasks.get((made as { id: string }).id)?.budgetUsd).toBe(2);
  });

  it("returns the reason when the service refuses", async () => {
    const tasks = evalTasks(deps(), worktreesDir);
    const made = await tasks.create({
      target: "coder",
      input: "do it",
      workspace: join(root, "repos", "other"),
      requestedBy: "evals:e_1",
    });
    expect(made).toMatchObject({
      error: expect.stringContaining("workspace_allowed"),
    });
  });

  it("reads the task once final, and finds the worktree its agent made", async () => {
    const tasks = evalTasks(deps(), worktreesDir);
    const made = (await tasks.create({
      target: "coder",
      input: "do it",
      workspace: trial(),
      requestedBy: "evals:e_1",
    })) as { id: string };
    expect(tasks.workdir(made.id)).toBeNull();
    store.tasks.setState(made.id, "working");
    store.tasks.setState(made.id, "completed", { result: "all done" });
    store.tasks.addCost(made.id, 0.25);
    const snap = await tasks.waitFinal(made.id, 1000);
    expect(snap).toEqual({
      state: "completed",
      result: "all done",
      costUsd: 0.25,
    });
    const wt = join(worktreesDir, `coder@task@${made.id}`);
    execFileSync(
      "git",
      ["worktree", "add", wt, "-b", `agent/coder@task@${made.id}`],
      {
        cwd: trial(),
      },
    );
    expect(tasks.workdir(made.id)).toBe(wt);
  });

  it("returns a task that is not final when the time is up, and cancels it", async () => {
    const tasks = evalTasks(deps(), worktreesDir);
    const made = (await tasks.create({
      target: "coder",
      input: "do it",
      workspace: trial(),
      requestedBy: "evals:e_1",
    })) as { id: string };
    const snap = await tasks.waitFinal(made.id, 10);
    expect(snap.state).toBe("submitted");
    await tasks.cancel(made.id);
    expect(store.tasks.get(made.id)?.state).toBe("canceled");
  });
});

describe("evalCommands", () => {
  it("runs an allowed command in the folder and reports its exit code", async () => {
    const cmds = evalCommands(deps().gate);
    mkdirSync(join(root, "work"));
    writeFileSync(join(root, "work", "marker.txt"), "x");
    const out = await cmds.run("coder", "ls", join(root, "work"));
    expect(out).toMatchObject({ allowed: true, exitCode: 0 });
    expect((out as { output: string }).output).toContain("marker.txt");
  });

  it("is not run when the gate denies it, with the rule's name", async () => {
    const cmds = evalCommands(deps().gate);
    const out = await cmds.run("coder", "rm -rf x", root);
    expect(out).toMatchObject({
      allowed: false,
      reason: "denied by eval_check",
    });
  });

  it("reports a failing command's exit code", async () => {
    const cmds = evalCommands(deps().gate);
    const out = await cmds.run("coder", "ls nope-missing", root);
    expect(out).toMatchObject({ allowed: true });
    expect((out as { exitCode: number }).exitCode).not.toBe(0);
  });
});

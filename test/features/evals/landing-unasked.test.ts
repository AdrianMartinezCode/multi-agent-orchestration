// `propose_change` with case changes alone lands without asking (ADR 0200/0201):
// the repo's real definitions and rules, a temp database and git repo, and every
// call made by a model turn through the real gate.

import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { FsAgentFolderReader as Agent } from "../../../src/adapters/out/definitions/fs-agent-folder.reader.ts";
import { FakeModel } from "../../../src/adapters/out/fake/fake-model.ts";
import { SqliteDatabase } from "../../../src/adapters/out/sqlite/sqlite-database.ts";
import type { ModelEvent } from "../../../src/core/model/domain/model/model-call.ts";
import {
  dispatcherProcess,
  nativeRunnerModule,
} from "../../../src/main/engine.module.ts";
import { systemClock } from "../../clock.ts";
import { AGENTS } from "../../definitions.ts";
import { hostPorts } from "../../ports.ts";
import { prolog } from "../../prolog.ts";
import { fsProject, projectDeps } from "../../support/agents.ts";
import { enqueue } from "../../support/messages.ts";
import { dismissApprovals } from "../../support/seed-approval.ts";
import { moveTask } from "../../support/seed-task.ts";
import {
  approvalApi,
  decideApproval,
  taskApi,
  taskPorts,
} from "../../support/tasks.ts";
import { withToolCalls } from "../../support/tool-calls.ts";
import { branchRepo, GOOD_CASE } from "./branch-repo.ts";

const { toolCall, text } = FakeModel;
const BRANCH = "agent/eval-designer@t_1";
const CASE = "agentbus/agents/builder/evals/regression/tests-first.md";

let dir: string;
let store: SqliteDatabase;
let repo: ReturnType<typeof branchRepo>;
/** The head of `BRANCH`, which changes `CASE` alone. */
let head: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "landing-unasked-"));
  store = new SqliteDatabase(join(dir, "agents.db"));
  repo = branchRepo();
  head = repo.onBranch(BRANCH, { [CASE]: GOOD_CASE });
});
afterEach(() => {
  store.close();
  rmSync(dir, { recursive: true, force: true });
  repo.remove();
});

/** A runtime over `store` whose model answers each request with the next step. */
function setup(steps: ModelEvent[][], agentId = "eval-lead") {
  const fake = new FakeModel((_req, call) => steps[call] ?? [text("done")]);
  const gate = prolog(AGENTS, {
    granted: (agent, key) => store.approvals.grantFor(agent, key) !== null,
  }).gate;
  const project = fsProject(AGENTS);
  const { native } = nativeRunnerModule(
    withToolCalls({
      clock: systemClock,
      store,
      gate,
      models: { get: () => fake },
      ...hostPorts,
      approvals: approvalApi({ store }),
      tasks: taskApi({
        store,
        gate,
        project,
        clock: systemClock,
        ...hostPorts,
      }),
      ...projectDeps({
        ...project,
        root: { ...project.root, definitionsDir: repo.dir },
      }),
    }),
  );
  const agent = new Agent({
    dir: join(AGENTS, agentId),
    memoryRoot: join(dir, "memory"),
  });
  const runner = dispatcherProcess({
    clock: systemClock,
    store,
    tasks: taskPorts(store),
    agents: (id) => (id === agentId ? agent : undefined),
    runners: { "claude-sdk": native },
    gate,
  });
  return { runner, fake };
}

const propose = (files: string[] = [CASE], branch = BRANCH) =>
  toolCall("propose_change", { case_changes: { branch, files } });

/** Two turns, each making the case-only call once. */
const twice = () => [[propose()], [text("done")], [propose()], [text("done")]];

const tell = (from: "human" | "source:ci" = "human", to = "eval-lead") =>
  enqueue(store, {
    thread: "t1",
    from,
    to,
    kind: "tell",
    body: "Land the new cases.",
    hops: 0,
  });

const opsTasks = () => store.tasks.list().filter((t) => t.agent === "ops");

/** The tool results of the model's last request, in call order. */
const resultsOf = (fake: FakeModel) =>
  (fake.requests.at(-1)?.messages ?? []).flatMap((m) =>
    m.role === "tool" ? [m.content] : [],
  );

/** The run a proposal of `mixed` names as its evidence. */
const storeRun = () =>
  store.evalRuns.create({
    id: "e_1",
    target: "builder",
    suite: "regression",
    kind: "regression",
    gitSha: null,
    dirty: false,
    trials: 1,
    status: "completed",
    costUsd: 0,
    createdBy: "eval-lead",
    startedAt: "2026-12-19T10:00:00.000Z",
    endedAt: null,
    pid: null,
    host: null,
  });

/** One proposal and the case changes: a batch the human is asked about. */
const mixed = () =>
  toolCall("propose_change", {
    proposals: [
      {
        target: "builder",
        change: "Run the tests before the commit",
        findings: ["f_1"],
        evidence_runs: ["e_1"],
      },
    ],
    case_changes: { branch: BRANCH, files: [CASE] },
  });

/** Runs one turn that makes the case-only call. */
async function callOnce(
  call = propose(),
  from: "human" | "source:ci" = "human",
) {
  const made = setup([[call]]);
  tell(from);
  await made.runner.runOnce();
  return made;
}

describe("the landing task's brief", () => {
  it("cites the standing decision and no approval for case changes alone", async () => {
    await callOnce();

    expect(store.approvals.pending()).toEqual([]);
    expect(opsTasks()).toHaveLength(1);
    const brief = opsTasks()[0]?.input ?? "";
    expect(brief).toContain(head);
    expect(brief).toContain("standing decision of 2026-12-27");
    expect(brief).toContain("ADR 0201");
    expect(brief).toContain("without an approval");
    expect(brief).toContain("Merge and apply without asking");
    expect(brief).not.toMatch(/approved/i);
    expect(brief).not.toMatch(/this approval/i);
  });

  it("says the human approved the commit for a granted batch with a proposal", async () => {
    storeRun();
    const { runner } = setup([[mixed()], [text("done")], [mixed()]]);
    tell();
    await runner.runOnce();
    expect(opsTasks()).toEqual([]);

    decideApproval(
      { store, tasks: taskPorts(store) },
      store.approvals.pending()[0]?.id as string,
      true,
    );
    await runner.runOnce();

    expect(opsTasks()).toHaveLength(1);
    expect(opsTasks()[0]?.input).toContain(
      `The human approved landing exactly commit ${head}`,
    );
  });

  it("asks first in a tainted thread, and then says the human approved", async () => {
    const { runner } = setup([[propose()], [text("done")], [propose()]]);
    tell("source:ci");
    expect(store.threadTainted("t1")).toBe(true);
    await runner.runOnce();

    expect(opsTasks()).toEqual([]);
    expect(store.approvals.pending()).toMatchObject([
      { action: "propose_change", rule: "tainted_thread/1" },
    ]);

    decideApproval(
      { store, tasks: taskPorts(store) },
      store.approvals.pending()[0]?.id as string,
      true,
    );
    await runner.runOnce();

    expect(opsTasks()).toHaveLength(1);
    expect(opsTasks()[0]?.input).toContain(
      `The human approved landing exactly commit ${head}`,
    );
  });
});

const git = (...args: string[]) =>
  execFileSync(
    "git",
    ["-c", "user.name=t", "-c", "user.email=t@localhost", ...args],
    { cwd: repo.dir, encoding: "utf8", stdio: "pipe" },
  ).trim();

/** A new branch whose one commit is what `stage` puts in the index. */
function stagedBranch(branch: string, stage: () => void) {
  git("switch", "-c", branch);
  stage();
  git("commit", "-m", "change");
  git("switch", "main");
}

const OTHER = "agent/eval-designer@t_2";
const onOther = (files: Record<string, string>) => () => {
  repo.onBranch(OTHER, files);
};
const SECOND = "agentbus/agents/builder/evals/regression/second.md";
const HELD = "agentbus/agents/builder/evals-holdout/x.md";
const LINK = "agentbus/agents/builder/evals/regression/link.md";
const SUB = "agentbus/evals/fixtures/sub";

describe("the server's checks of case changes alone", () => {
  it.each([
    {
      name: "a branch that changes one file more than listed",
      make: onOther({ [CASE]: GOOD_CASE, [SECOND]: GOOD_CASE }),
      files: [CASE],
      why: "not listed",
    },
    {
      name: "a listed file the branch did not change",
      make: onOther({ [CASE]: GOOD_CASE }),
      files: [CASE, SECOND],
      why: "listed but not changed",
    },
    {
      name: "a file outside the eval folders",
      make: onOther({ "src/x.ts": "export {};\n" }),
      files: ["src/x.ts"],
      why: "must be below",
    },
    {
      name: "a file in a held-out folder",
      make: onOther({ [HELD]: GOOD_CASE }),
      files: [HELD],
      why: "held-out",
    },
    {
      name: "a symlink",
      make: () =>
        stagedBranch(OTHER, () => {
          mkdirSync(join(repo.dir, LINK, ".."), { recursive: true });
          symlinkSync("../../../../../README.md", join(repo.dir, LINK));
          git("add", "-A");
        }),
      files: [LINK],
      why: "symlink or submodule",
    },
    {
      name: "a submodule",
      make: () =>
        stagedBranch(OTHER, () => {
          const sha = git("rev-parse", "HEAD");
          git("update-index", "--add", "--cacheinfo", `160000,${sha},${SUB}`);
        }),
      files: [SUB],
      why: "symlink or submodule",
    },
    {
      name: "a case file that does not parse",
      make: onOther({ [CASE]: "no frontmatter at all\n" }),
      files: [CASE],
      why: "tests-first.md",
    },
    {
      name: "a rubric file that does not parse",
      make: onOther({
        "agentbus/evals/rubrics/tests-first.md":
          "---\nname: tests-first\ndescription: Tests come first.\n---\n## Pass\n## Fail\n## Not a failure\n## Output\n",
      }),
      files: ["agentbus/evals/rubrics/tests-first.md"],
      why: "## Examples",
    },
  ])("refuses $name, with no task and no approval", async (row) => {
    row.make();
    const { fake } = await callOnce(propose(row.files, OTHER));

    expect(resultsOf(fake)[0]).toContain("propose_change:");
    expect(resultsOf(fake)[0]).toContain(row.why);
    expect(store.tasks.list()).toEqual([]);
    expect(store.approvals.pending()).toEqual([]);
  });

  it("refuses a caller without the evals lead's role, with no task and no approval", async () => {
    const { runner, fake } = setup([[propose()]], "eval-designer");
    tell("human", "eval-designer");
    await runner.runOnce();

    expect(resultsOf(fake)[0]).toMatch(/denied/i);
    expect(store.tasks.list()).toEqual([]);
    expect(store.approvals.pending()).toEqual([]);
  });

  it("pins the branch's head at the time of the call in the ops brief", async () => {
    const newer = repo.onBranch(BRANCH, {
      [CASE]: `${GOOD_CASE}Then run them.\n`,
    });
    await callOnce();

    const brief = opsTasks()[0]?.input ?? "";
    expect(new Set(brief.match(/\b[0-9a-f]{40}\b/g))).toEqual(new Set([newer]));
  });
});

describe("a repeated case-only call", () => {
  /** Both tells are queued first, so the second turn runs before ops' task. */
  const firstTurn = async () => {
    const made = setup(twice());
    tell();
    tell();
    await made.runner.runOnce();
    expect(opsTasks()).toHaveLength(1);
    return { ...made, id: opsTasks()[0]?.id as string };
  };

  it("makes no second ops task and names the first one and its state", async () => {
    const { runner, fake, id } = await firstTurn();
    await runner.runOnce();

    expect(opsTasks().map((t) => t.id)).toEqual([id]);
    const result = resultsOf(fake).at(-1);
    expect(result).toContain(id);
    expect(result).toContain("submitted");
  });

  it.each(["failed", "canceled"] as const)(
    "names the first task as %s once it ended that way",
    async (state) => {
      const { runner, fake, id } = await firstTurn();
      if (state === "failed") moveTask(store.tasks, id, "working");
      moveTask(store.tasks, id, state, { error: "it ended" });
      await runner.runOnce();

      expect(opsTasks().map((t) => t.id)).toEqual([id]);
      const result = resultsOf(fake).at(-1);
      expect(result).toContain(id);
      expect(result).toContain(state);
      expect(result).toContain("new commit");
    },
  );

  it("makes no second ops task after a restart over the same database", async () => {
    const { id } = await firstTurn();
    store.close();
    store = new SqliteDatabase(join(dir, "agents.db"));
    const { runner, fake } = setup([[propose()]]);
    await runner.runOnce();

    expect(opsTasks().map((t) => t.id)).toEqual([id]);
    const result = resultsOf(fake).at(-1);
    expect(result).toContain(id);
    expect(result).toContain("submitted");
  });

  it("makes one ops task for two identical calls in one model turn", async () => {
    const { runner, fake } = setup([[propose(), propose()]]);
    tell();
    await runner.runOnce();

    expect(resultsOf(fake)).toHaveLength(2);
    expect(opsTasks()).toHaveLength(1);
    expect(resultsOf(fake)[1]).toContain(opsTasks()[0]?.id as string);
  });
});

describe("cases the human rejected with their batch", () => {
  /** The human rejects the mixed batch; the model's next call is `next`. */
  const rejectedThen = async (next: ModelEvent) => {
    storeRun();
    const made = setup([[mixed()], [text("done")], [next]]);
    tell();
    await made.runner.runOnce();
    const id = store.approvals.pending()[0]?.id as string;
    decideApproval({ store, tasks: taskPorts(store) }, id, false);
    return made;
  };

  const expectRefused = (fake: FakeModel) => {
    expect(opsTasks()).toEqual([]);
    expect(store.approvals.pending()).toEqual([]);
    const result = resultsOf(fake).at(-1);
    expect(result).toMatch(/^error: propose_change:/);
    expect(result).toContain(head);
    expect(result).toContain("rejected");
    expect(result).toContain("do not send these cases again alone");
  };

  it("do not land when sent again alone", async () => {
    const { runner, fake } = await rejectedThen(propose());
    await runner.runOnce();

    expectRefused(fake);
  });

  it("do not land alone after a restart over the same database", async () => {
    await rejectedThen(text("done"));
    store.close();
    store = new SqliteDatabase(join(dir, "agents.db"));
    const { runner, fake } = setup([[propose()]]);
    await runner.runOnce();

    expectRefused(fake);
  });

  it("do not land alone from another branch at the same commit", async () => {
    const copy = "agent/eval-designer@t_3";
    git("branch", copy, head);
    const { runner, fake } = await rejectedThen(propose([CASE], copy));
    await runner.runOnce();

    expectRefused(fake);
  });

  it("do not stop another commit from landing unasked", async () => {
    const { runner } = await rejectedThen(propose());
    const newer = repo.onBranch(BRANCH, {
      [CASE]: `${GOOD_CASE}Then run them.\n`,
    });
    await runner.runOnce();

    expect(store.approvals.pending()).toEqual([]);
    expect(opsTasks()).toHaveLength(1);
    expect(opsTasks()[0]?.input).toContain(newer);
  });

  it("are still asked about in a batch with a proposal", async () => {
    const { runner } = await rejectedThen(mixed());
    await runner.runOnce();

    expect(opsTasks()).toEqual([]);
    expect(store.approvals.pending()).toMatchObject([
      { action: "propose_change" },
    ]);
  });

  it("do not include those of an approval that was only dismissed", async () => {
    storeRun();
    const { runner } = setup([[mixed()], [text("done")], [propose()]]);
    tell();
    await runner.runOnce();
    expect(store.approvals.pending()).toHaveLength(1);
    dismissApprovals(store.approvals, "t1", "canceled");
    tell();
    await runner.runOnce();

    expect(store.approvals.pending()).toEqual([]);
    expect(opsTasks()).toHaveLength(1);
    expect(opsTasks()[0]?.input).toContain(head);
  });
});

describe("what propose_change says about case changes alone", () => {
  it("describes that they need no approval, except in a thread holding an outside event", async () => {
    const { fake } = await callOnce();

    const tool = fake.requests[0]?.tools.find(
      (t) => t.name === "propose_change",
    );
    expect(tool?.description).toContain("no approval");
    expect(tool?.description).toContain("outside event");
  });

  it("does not call the unasked landing approved", async () => {
    const { fake } = await callOnce();

    expect(resultsOf(fake)[0]).toContain("for ops lands commit");
    expect(resultsOf(fake)[0]).not.toMatch(/approved/i);
  });
});

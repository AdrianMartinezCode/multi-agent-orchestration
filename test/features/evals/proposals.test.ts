// propose_change: the owning lead of a target, the payload, the hash a grant
// covers and the rows and task ops an approved batch writes (ADR 0162 §6, E4).
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { openDatabase } from "../../../src/adapters/out/sqlite/schema.ts";
import { SqliteDecisionReader } from "../../../src/adapters/out/sqlite/sqlite-decision.reader.ts";
import { DomainError } from "../../../src/core/shared/domain.error.ts";
import {
  PROPOSE_CHANGE,
  type ProposeChange,
  parseProposeChange,
} from "../../../src/features/evals/adapters/in/turn/proposal.tools.ts";
import { sqliteEvalsRepository } from "../../../src/features/evals/adapters/out/sqlite/evals-repositories.ts";
import { ProposeChangesCommand } from "../../../src/features/evals/commands/propose-changes/propose-changes.command.ts";
import { ProposeChangesUseCase } from "../../../src/features/evals/commands/propose-changes/propose-changes.use-case.ts";
import type { BranchRead } from "../../../src/features/evals/domain/model/case-changes.ts";
import { landingInput } from "../../../src/features/evals/domain/model/landing-task.ts";
import { owningLead } from "../../../src/features/evals/domain/model/proposal.ts";
import type { EvalsRepository } from "../../../src/features/evals/ports/out/evals.repository.ts";
import { FindTargetUseCase } from "../../../src/features/evals/queries/find-target/find-target.use-case.ts";
import { PrepareProposalsQuery } from "../../../src/features/evals/queries/prepare-proposals/prepare-proposals.query.ts";
import { PrepareProposalsUseCase } from "../../../src/features/evals/queries/prepare-proposals/prepare-proposals.use-case.ts";
import type { FeatureAction } from "../../../src/features/types.ts";

/** The term the gate reads of a batch. */
const proposeTerm = (a: ProposeChange) =>
  PROPOSE_CHANGE.term(a as unknown as FeatureAction, {} as never);

type Known = {
  teams: readonly { id: string; lead: string; members: readonly string[] }[];
  hasAgent: (id: string) => boolean;
  runExists: (id: string) => boolean;
  rejected: () => readonly Record<string, unknown>[];
  branchChanges: (branch: string) => BranchRead;
  contentError: (commit: string, path: string) => string | null;
};

/** `prepare-proposals` over the fakes of a test; a refusal as `{ error }`. */
function prepareProposeChange(
  action: ProposeChange,
  known: Known,
): { action: ProposeChange } | { error: string } {
  const findTarget = new FindTargetUseCase(
    { execute: ({ id }) => (known.hasAgent(id) ? ({ id } as never) : null) },
    { execute: () => ({ teams: known.teams }) as never },
  );
  const useCase = new PrepareProposalsUseCase(
    findTarget,
    { get: (id) => (known.runExists(id) ? ({ id } as never) : null) },
    { changes: known.branchChanges, contentError: known.contentError },
    {
      execute: () =>
        known
          .rejected()
          .map((args) => ({ action: "propose_change", args }) as never),
    },
  );
  try {
    const batch = useCase.execute(
      new PrepareProposalsQuery(action.proposals, action.caseChanges),
    );
    return { action: { ...action, ...batch } };
  } catch (e) {
    if (e instanceof DomainError) return { error: e.message };
    throw e;
  }
}

/** `propose-changes` over the fakes of a test. */
function executeProposals(
  deps: {
    evalProposals: ConstructorParameters<typeof ProposeChangesUseCase>[0];
    ids: ConstructorParameters<typeof ProposeChangesUseCase>[3];
    clock: ConstructorParameters<typeof ProposeChangesUseCase>[4];
    taskState: (id: string) => string | undefined;
  },
  action: ProposeChange,
  base: ConstructorParameters<typeof ProposeChangesCommand>[1],
  budgetFor: (agent: string) => number | undefined = () => undefined,
  approved = false,
) {
  return new ProposeChangesUseCase(
    deps.evalProposals,
    { execute: ({ id }) => ({ maxBudgetUsd: budgetFor(id) }) as never },
    {
      execute: ({ id }) => {
        const state = deps.taskState(id);
        return state === undefined ? [] : ([{ state }] as never);
      },
    },
    deps.ids,
    deps.clock,
    { run: (work) => work() },
  ).execute(new ProposeChangesCommand(action, base, approved, [], {}));
}

const teams = [
  { id: "dev", lead: "lead", members: ["lead", "builder", "reviewer"] },
  { id: "ui", lead: "ui-lead", members: ["ui-lead", "ui-designer"] },
];

describe("owningLead", () => {
  it("gives the lead of the team the agent is in", () => {
    expect(owningLead(teams, "builder")).toBe("lead");
    expect(owningLead(teams, "ui-designer")).toBe("ui-lead");
  });
  it("gives the lead of team:<id>", () => {
    expect(owningLead(teams, "team:dev")).toBe("lead");
  });
  it("gives ops to an agent in no team", () => {
    expect(owningLead(teams, "researcher")).toBe("ops");
  });
  it("gives null for a team that does not exist", () => {
    expect(owningLead(teams, "team:nope")).toBeNull();
  });
});

const CASE_FILE = "agentbus/agents/builder/evals/regression/a.md";
const OTHER_CASE_FILE = "agentbus/agents/builder/evals/regression/c.md";

const payload = (over: Record<string, unknown> = {}) => ({
  proposals: [
    {
      target: "builder",
      change: "Run the tests before the commit",
      findings: ["f_1"],
      evidence_runs: ["e_1", "e_2"],
    },
    {
      target: "researcher",
      change: "Cite a source for each claim",
      findings: ["f_2", "f_3"],
      evidence_runs: ["e_3"],
    },
  ],
  case_changes: { branch: "agent/eval-designer@t_1", files: [CASE_FILE] },
  ...over,
});

function parsed(over: Record<string, unknown> = {}): ProposeChange {
  const made = parseProposeChange(payload(over));
  if ("error" in made) throw new Error(made.error);
  return made.action;
}

describe("parseProposeChange", () => {
  it("reads the batch and the case changes", () => {
    const a = parsed();
    expect(a.kind).toBe("propose_change");
    expect(a.proposals).toHaveLength(2);
    expect(a.proposals[0]).toEqual({
      target: "builder",
      change: "Run the tests before the commit",
      findings: ["f_1"],
      evidenceRuns: ["e_1", "e_2"],
    });
    expect(a.caseChanges).toEqual({
      branch: "agent/eval-designer@t_1",
      files: [CASE_FILE],
    });
  });

  it("allows a batch with no case changes", () => {
    const { case_changes: _drop, ...rest } = payload();
    const made = parseProposeChange(rest);
    expect("error" in made).toBe(false);
  });

  it("allows a case-only batch: case changes with no proposals, listed or left out", () => {
    for (const over of [{ proposals: [] }, { proposals: undefined }]) {
      const made = parseProposeChange(payload(over));
      if ("error" in made) throw new Error(made.error);
      expect(made.action.proposals).toEqual([]);
      expect(made.action.caseChanges).toEqual({
        branch: "agent/eval-designer@t_1",
        files: [CASE_FILE],
      });
    }
  });

  it.each([
    ["no proposals and no case changes", { proposals: [], case_changes: null }],
    ["nothing at all", { proposals: undefined, case_changes: undefined }],
    ["proposals not a list", { proposals: "x" }],
    [
      "case changes naming a held-out folder",
      {
        proposals: [],
        case_changes: {
          branch: "agent/b",
          files: ["agentbus/agents/builder/evals/evals-holdout/h.md"],
        },
      },
    ],
    [
      "a proposal without a target",
      { proposals: [{ change: "x", findings: ["f"], evidence_runs: ["e"] }] },
    ],
    [
      "a proposal without a change",
      {
        proposals: [
          { target: "builder", findings: ["f"], evidence_runs: ["e"] },
        ],
      },
    ],
    [
      "a proposal without findings",
      {
        proposals: [
          {
            target: "builder",
            change: "x",
            findings: [],
            evidence_runs: ["e"],
          },
        ],
      },
    ],
    [
      "a proposal without evidence",
      {
        proposals: [
          {
            target: "builder",
            change: "x",
            findings: ["f"],
            evidence_runs: [],
          },
        ],
      },
    ],
    ["case_changes without files", { case_changes: { branch: "agent/b" } }],
  ])("is an error for %s", (_name, over) => {
    const made = parseProposeChange(payload(over));
    expect("error" in made).toBe(true);
  });
});

describe("parseProposeChange case_changes names", () => {
  const BRANCH = "agent/eval-designer@t_1";
  const withCases = (branch: string, files: string[]) =>
    parseProposeChange(payload({ case_changes: { branch, files } }));
  const refused = { error: expect.stringMatching(/^propose_change:/) };

  /** A branch name of exactly `n` characters. */
  const branchOf = (n: number) => `agent/${"a".repeat(n - "agent/".length)}`;
  /** A rubric path of exactly `n` characters. */
  const fileOf = (n: number) =>
    `agentbus/evals/rubrics/${"a".repeat(n - "agentbus/evals/rubrics/.md".length)}.md`;

  it.each([
    ["main", "main"],
    ["a space", "agent/x y"],
    ["a semicolon", "agent/x;rm"],
    ["a '..' segment", "agent/../x"],
    ["an option", "--all"],
    ["a leading '-' after agent/", "agent/-x"],
    ["an embedded newline", "agent/x\ny"],
    ["a trailing newline", "agent/x\n"],
    ["leading whitespace", " agent/x"],
    ["trailing whitespace", "agent/x "],
    ["more than 120 characters", branchOf(121)],
  ])("refuses a branch with %s", (_name, branch) => {
    expect(withCases(branch, [CASE_FILE])).toEqual(refused);
  });

  it.each([
    ["outside evals/ in an agent folder", "agentbus/agents/a/agent.md"],
    ["that climbs out with '..'", "agentbus/agents/a/evals/../agent.md"],
    ["with a '.' segment", "agentbus/agents/a/evals/./h.md"],
    ["with a segment starting with '-'", "agentbus/agents/a/evals/-h.md"],
    ["that is absolute", "/etc/x"],
    ["in src/", "src/a.ts"],
    ["with a space", "agentbus/agents/a/evals/a b.md"],
    ["with a backtick", "agentbus/agents/a/evals/a`b.md"],
    ["with an embedded newline", "agentbus/agents/a/evals/a\nb.md"],
    ["with a trailing newline", "agentbus/agents/a/evals/a.md\n"],
    ["with leading whitespace", " agentbus/agents/a/evals/a.md"],
    ["with trailing whitespace", "agentbus/agents/a/evals/a.md "],
    ["of an agent's evals at the root", "agents/a/evals/regression/h.md"],
    ["of a team's evals at the root", "teams/dev/evals/regression/h.md"],
    ["of a rubric at the root", "evals/rubrics/r.md"],
    ["of a fixture at the root", "evals/fixtures/x/y"],
    ["over 200 characters", fileOf(201)],
  ])("refuses a file %s", (_name, file) => {
    expect(withCases(BRANCH, [file])).toEqual(refused);
  });

  it.each([
    "agentbus/agents/a/evals/holdout/h.md",
    "agentbus/agents/a/evals/evals-holdout/h.md",
  ])("refuses a held-out folder inside an allowed one: %s", (file) => {
    expect(withCases(BRANCH, [file])).toEqual(refused);
  });

  it("refuses the same file named twice", () => {
    expect(withCases(BRANCH, [CASE_FILE, CASE_FILE])).toEqual(refused);
  });

  it.each([
    "agentbus/agents/a/evals/regression/h.md",
    "agentbus/teams/dev/evals/regression/h.md",
    "agentbus/evals/fixtures/small-ts/.gitignore",
    "agentbus/evals/rubrics/r.md",
  ])("accepts a file below an allowed folder: %s", (file) => {
    expect(withCases(BRANCH, [file])).toMatchObject({
      action: { caseChanges: { branch: BRANCH, files: [file] } },
    });
  });

  it.each([
    ["a task branch", "agent/builder@task@t_1"],
    ["120 characters", branchOf(120)],
  ])("accepts a branch of %s", (_name, branch) => {
    expect(withCases(branch, [CASE_FILE])).toMatchObject({
      action: { caseChanges: { branch, files: [CASE_FILE] } },
    });
  });

  it("accepts a file of 200 characters", () => {
    expect(withCases(BRANCH, [fileOf(200)])).toMatchObject({
      action: { caseChanges: { branch: BRANCH, files: [fileOf(200)] } },
    });
  });
});

const COMMIT = "a".repeat(40);
const added = (path: string) => ({
  path,
  oldMode: "000000",
  newMode: "100644",
});
/** A branch that added exactly `files`, all of them good. */
const holding = (files: string[], commit = COMMIT) => ({
  branchChanges: (_branch: string) => ({ commit, changes: files.map(added) }),
  contentError: (_commit: string, _path: string): string | null => null,
});

describe("prepareProposeChange", () => {
  const known = {
    teams,
    hasAgent: (id: string) => ["builder", "researcher", "lead"].includes(id),
    runExists: (id: string) => ["e_1", "e_2", "e_3"].includes(id),
    rejected: () => [],
    ...holding([CASE_FILE]),
  };

  it("adds the sorted, distinct leads and a hash of the payload", () => {
    const made = prepareProposeChange(parsed(), known);
    if ("error" in made) throw new Error(made.error);
    expect(made.action.leads).toEqual(["lead", "ops"]);
    expect(made.action.hash).toMatch(/^[0-9a-f]{16}$/);
    expect(proposeTerm(made.action)).toEqual([
      "propose_change",
      '["lead","ops"]',
      made.action.hash,
    ]);
  });

  it("gives the same hash for the same payload and another for a changed one", () => {
    const hashOf = (a: ProposeChange) => {
      const made = prepareProposeChange(a, known);
      if ("error" in made) throw new Error(made.error);
      return made.action.hash;
    };
    expect(hashOf(parsed())).toBe(hashOf(parsed()));
    const fewer = parsed({ proposals: payload().proposals.slice(0, 1) });
    expect(hashOf(fewer)).not.toBe(hashOf(parsed()));
  });

  describe("a case-only batch (ADR 0168 §4)", () => {
    const caseOnly = () => parsed({ proposals: [] });

    it("needs no evidence run and no target: no leads, a hash of the case changes", () => {
      const made = prepareProposeChange(caseOnly(), {
        ...known,
        runExists: () => false,
        hasAgent: () => false,
      });
      if ("error" in made) throw new Error(made.error);
      expect(made.action.leads).toEqual([]);
      expect(made.action.hash).toMatch(/^[0-9a-f]{16}$/);
      expect(proposeTerm(made.action)).toEqual([
        "propose_change",
        "[]",
        made.action.hash,
      ]);
    });

    it("has a hash that changes with the branch or the files", () => {
      const hashOf = (case_changes: { branch: string; files: string[] }) => {
        const made = prepareProposeChange(
          parsed({ proposals: [], case_changes }),
          { ...known, ...holding(case_changes.files) },
        );
        if ("error" in made) throw new Error(made.error);
        return made.action.hash;
      };
      const a = hashOf({ branch: "agent/b", files: [CASE_FILE] });
      expect(hashOf({ branch: "agent/b", files: [CASE_FILE] })).toBe(a);
      expect(
        hashOf({ branch: "agent/b", files: [CASE_FILE, OTHER_CASE_FILE] }),
      ).not.toBe(a);
      expect(hashOf({ branch: "agent/other", files: [CASE_FILE] })).not.toBe(a);
    });

    it("still checks the proposals a mixed batch has", () => {
      const made = prepareProposeChange(
        parsed({
          proposals: [
            {
              target: "builder",
              change: "x",
              findings: ["f"],
              evidence_runs: ["e_9"],
            },
          ],
        }),
        known,
      );
      expect(made).toEqual({ error: expect.stringContaining("e_9") });
    });
  });

  it("is an error for a target that is no agent or team", () => {
    const made = prepareProposeChange(
      parsed({
        proposals: [
          {
            target: "ghost",
            change: "x",
            findings: ["f"],
            evidence_runs: ["e_1"],
          },
        ],
      }),
      known,
    );
    expect(made).toEqual({ error: expect.stringContaining("ghost") });
  });

  it("is an error for a run that does not exist", () => {
    const made = prepareProposeChange(
      parsed({
        proposals: [
          {
            target: "builder",
            change: "x",
            findings: ["f"],
            evidence_runs: ["e_9"],
          },
        ],
      }),
      known,
    );
    expect(made).toEqual({ error: expect.stringContaining("e_9") });
  });

  it("accepts team:<id> as a target", () => {
    const made = prepareProposeChange(
      parsed({
        proposals: [
          {
            target: "team:dev",
            change: "x",
            findings: ["f"],
            evidence_runs: ["e_1"],
          },
        ],
      }),
      known,
    );
    expect("error" in made).toBe(false);
  });

  describe("what the case changes' branch holds", () => {
    const BRANCH = "agent/eval-designer@t_1";
    const casesOf = (files: string[]) =>
      parsed({ proposals: [], case_changes: { branch: BRANCH, files } });
    const holds = (
      changes: { path: string; oldMode: string; newMode: string }[],
    ) => ({
      ...known,
      branchChanges: () => ({ commit: COMMIT, changes }),
    });
    const refusal = (files: string[], deps: typeof known) => {
      const made = prepareProposeChange(casesOf(files), deps);
      if (!("error" in made)) throw new Error("not refused");
      expect(made.error).toMatch(/^propose_change:/);
      return made.error;
    };

    it("keeps the commit the branch was read at with the branch and files", () => {
      const asked: string[] = [];
      const made = prepareProposeChange(casesOf([CASE_FILE]), {
        ...known,
        branchChanges: (branch: string) => {
          asked.push(branch);
          return { commit: COMMIT, changes: [added(CASE_FILE)] };
        },
      });
      expect(made).toMatchObject({
        action: {
          caseChanges: { branch: BRANCH, files: [CASE_FILE], commit: COMMIT },
        },
      });
      expect(asked).toEqual([BRANCH]);
    });

    it("gives another hash for the same batch at another commit", () => {
      const hashAt = (commit: string) => {
        const made = prepareProposeChange(casesOf([CASE_FILE]), {
          ...known,
          ...holding([CASE_FILE], commit),
        });
        if ("error" in made) throw new Error(made.error);
        return made.action.hash;
      };
      expect(hashAt("b".repeat(40))).not.toBe(hashAt(COMMIT));
    });

    it("refuses a branch that changed a file not listed, naming it", () => {
      const deps = holds([added(CASE_FILE), added(OTHER_CASE_FILE)]);
      expect(refusal([CASE_FILE], deps)).toContain(OTHER_CASE_FILE);
    });

    it("refuses a listed file the branch did not change, naming it", () => {
      const deps = holds([added(CASE_FILE)]);
      expect(refusal([CASE_FILE, OTHER_CASE_FILE], deps)).toContain(
        OTHER_CASE_FILE,
      );
    });

    it("refuses a branch with no change", () => {
      refusal([CASE_FILE], holds([]));
    });

    it.each([
      ["adds a symlink", "000000", "120000"],
      ["deletes a symlink", "120000", "000000"],
      ["adds a submodule", "000000", "160000"],
      ["deletes a submodule", "160000", "000000"],
    ])("refuses a branch that %s", (_name, oldMode, newMode) => {
      refusal([CASE_FILE], holds([{ path: CASE_FILE, oldMode, newMode }]));
    });

    it("refuses a branch that could not be read", () => {
      refusal([CASE_FILE], {
        ...known,
        branchChanges: () => ({ error: "no branch" }),
      } as unknown as typeof known);
    });

    it("refuses a changed file that does not parse, with why", () => {
      const why = `${CASE_FILE}: no frontmatter`;
      const deps = { ...known, contentError: () => why };
      expect(refusal([CASE_FILE], deps)).toContain(why);
    });

    it("checks each changed file at the commit, but no deleted one", () => {
      const checked: [string, string][] = [];
      const made = prepareProposeChange(casesOf([CASE_FILE, OTHER_CASE_FILE]), {
        ...holds([
          added(CASE_FILE),
          { path: OTHER_CASE_FILE, oldMode: "100644", newMode: "000000" },
        ]),
        contentError: (commit: string, path: string) => {
          checked.push([commit, path]);
          return null;
        },
      });
      expect("error" in made).toBe(false);
      expect(checked).toEqual([[COMMIT, CASE_FILE]]);
    });
  });
});

describe("executeProposals", () => {
  let db: ReturnType<typeof openDatabase>;
  let store: EvalsRepository;
  beforeEach(() => {
    db = openDatabase(":memory:");
    store = sqliteEvalsRepository(db, new SqliteDecisionReader(db));
  });
  afterEach(() => db.close());

  let n = 0;
  const deps = () => ({
    ...sqliteEvalsRepository(db, new SqliteDecisionReader(db)),
    ids: { uuid: () => `u_${++n}`, taskId: () => `t_${++n}` },
    clock: { now: () => Date.parse("2026-12-19T10:00:00.000Z") },
    taskState: () => undefined,
  });

  const approved = (
    over: Record<string, unknown> = {},
    files = [CASE_FILE],
  ): ProposeChange => {
    const prepared = prepareProposeChange(parsed(over), {
      teams,
      hasAgent: () => true,
      runExists: () => true,
      rejected: () => [],
      ...holding(files),
    });
    if ("error" in prepared) throw new Error(prepared.error);
    return prepared.action;
  };
  const landingOp = (id: string | undefined, action: ProposeChange) => {
    const cases = action.caseChanges;
    if (!cases?.commit) throw new Error("no pinned case changes");
    return {
      op: "create",
      id,
      agent: "ops",
      input: landingInput({ ...cases, commit: cases.commit }, false),
      requestedBy: "human",
      budgetUsd: 5,
    };
  };
  const fromReview = {
    requestedBy: "eval-lead",
    parentTaskId: "t_review",
    replyThread: "task:t_review",
    cause: "m_1",
  };

  it("given two proposals, then two approved rows and two task ops to their leads", () => {
    const prepared = prepareProposeChange(parsed({ case_changes: undefined }), {
      teams,
      hasAgent: () => true,
      runExists: () => true,
      rejected: () => [],
      ...holding([CASE_FILE]),
    });
    if ("error" in prepared) throw new Error(prepared.error);
    const out = executeProposals(deps(), prepared.action, {
      requestedBy: "eval-lead",
      parentTaskId: "t_review",
      replyThread: "task:t_review",
      cause: "m_1",
    });
    expect(out.ops).toHaveLength(2);
    expect(out.ops.map((o) => (o.op === "create" ? o.agent : ""))).toEqual([
      "lead",
      "ops",
    ]);
    const first = out.ops[0];
    expect(first).toMatchObject({
      op: "create",
      requestedBy: "eval-lead",
      parentTaskId: "t_review",
      replyThread: "task:t_review",
    });
    expect(first?.op === "create" && first.input).toContain(
      "Run the tests before the commit",
    );
    const rows = store.evalProposals.list();
    expect(rows).toHaveLength(2);
    expect(rows.every((r) => r.status === "approved")).toBe(true);
    const builder = rows.find((r) => r.target === "builder");
    expect(builder).toMatchObject({
      findings: ["f_1"],
      evidence: ["e_1", "e_2"],
      beforeRun: "e_1",
      change: "Run the tests before the commit",
    });
    expect(builder?.taskId).toBe(first?.op === "create" ? first.id : "");
    expect(out.proposalIds).toHaveLength(2);
  });

  it("given no case changes, then no task to land anything", () => {
    const out = executeProposals(
      deps(),
      approved({ case_changes: undefined }),
      fromReview,
    );
    expect(out.ops).toHaveLength(2);
    expect(out.landingTask).toBeUndefined();
  });

  it("given proposals and case changes, then the proposal tasks as before and one landing task last", () => {
    // The same ids for both calls, so the proposal ops can be compared.
    const run = (action: ProposeChange) => {
      let id = 0;
      return executeProposals(
        {
          ...deps(),
          evalProposals: { add: () => {} },
          ids: { uuid: () => `u_${++id}`, taskId: () => `t_${++id}` },
        },
        action,
        fromReview,
        () => 3,
      );
    };
    const without = run(approved({ case_changes: undefined }));
    const action = approved();
    const out = run(action);
    expect(out.proposalIds).toEqual(without.proposalIds);
    expect(out.ops.slice(0, -1)).toEqual(without.ops);
    expect(out.ops.at(-1)).toEqual(landingOp(out.landingTask, action));
  });

  it("writes nothing when the action was not prepared with leads", () => {
    expect(() =>
      executeProposals(deps(), parsed(), { requestedBy: "x" }),
    ).toThrow();
    expect(store.evalProposals.list()).toEqual([]);
  });

  it("given a case-only batch, then no row and one task for ops that lands the approved commit", () => {
    const files = [CASE_FILE, OTHER_CASE_FILE];
    const action = approved(
      {
        proposals: [],
        case_changes: { branch: "agent/eval-designer@t_1", files },
      },
      files,
    );
    const out = executeProposals(deps(), action, fromReview, () => 99);
    expect(out.landingTask).toEqual(expect.any(String));
    expect(out).toEqual({
      proposalIds: [],
      ops: [landingOp(out.landingTask, action)],
      landingTask: out.landingTask,
    });
    const op = out.ops[0];
    const input = op?.op === "create" ? op.input : "";
    expect(input).toContain(COMMIT);
    for (const file of files) expect(input).toContain(file);
    expect(store.evalProposals.list()).toEqual([]);
  });

  it("writes nothing for a case-only batch that was not prepared", () => {
    expect(() =>
      executeProposals(deps(), parsed({ proposals: [] }), {
        requestedBy: "x",
      }),
    ).toThrow();
  });
});

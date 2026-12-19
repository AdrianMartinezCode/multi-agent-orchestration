// propose_change: the owning lead of a target, the payload, the hash a grant
// covers and the rows and task ops an approved batch writes (ADR 0162 §6, E4).
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { openDatabase } from "../../../src/adapters/sqlite/schema.ts";
import { SqliteEvals } from "../../../src/features/evals/adapters/sqlite.ts";
import {
  executeProposals,
  owningLead,
  type ProposeChange,
  parseProposeChange,
  prepareProposeChange,
  proposeTerm,
} from "../../../src/features/evals/app/proposals.ts";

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
  case_changes: { branch: "agent/eval-designer@t_1", files: ["a.md"] },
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
      files: ["a.md"],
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
        files: ["a.md"],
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
          branch: "b",
          files: ["data/evals-holdout/builder/h.md"],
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
    ["case_changes without files", { case_changes: { branch: "b" } }],
  ])("is an error for %s", (_name, over) => {
    const made = parseProposeChange(payload(over));
    expect("error" in made).toBe(true);
  });
});

describe("prepareProposeChange", () => {
  const known = {
    teams,
    hasAgent: (id: string) => ["builder", "researcher", "lead"].includes(id),
    runExists: (id: string) => ["e_1", "e_2", "e_3"].includes(id),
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
          known,
        );
        if ("error" in made) throw new Error(made.error);
        return made.action.hash;
      };
      const a = hashOf({ branch: "b", files: ["a.md"] });
      expect(hashOf({ branch: "b", files: ["a.md"] })).toBe(a);
      expect(hashOf({ branch: "b", files: ["a.md", "c.md"] })).not.toBe(a);
      expect(hashOf({ branch: "other", files: ["a.md"] })).not.toBe(a);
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
});

describe("executeProposals", () => {
  let db: ReturnType<typeof openDatabase>;
  let store: SqliteEvals;
  beforeEach(() => {
    db = openDatabase(":memory:");
    store = new SqliteEvals(db);
  });
  afterEach(() => db.close());

  let n = 0;
  const deps = () => ({
    store,
    ids: { uuid: () => `u_${++n}`, taskId: () => `t_${++n}` },
    clock: { now: () => Date.parse("2026-12-19T10:00:00.000Z") },
  });

  it("given two proposals, then two approved rows and two task ops to their leads", () => {
    const prepared = prepareProposeChange(parsed(), {
      teams,
      hasAgent: () => true,
      runExists: () => true,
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
    const rows = store.listProposals();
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

  it("writes nothing when the action was not prepared with leads", () => {
    expect(() =>
      executeProposals(deps(), parsed(), { requestedBy: "x" }),
    ).toThrow();
    expect(store.listProposals()).toEqual([]);
  });

  it("given a case-only batch, then no row and no task: the grant is the whole effect", () => {
    const prepared = prepareProposeChange(parsed({ proposals: [] }), {
      teams,
      hasAgent: () => true,
      runExists: () => true,
    });
    if ("error" in prepared) throw new Error(prepared.error);
    const out = executeProposals(deps(), prepared.action, {
      requestedBy: "eval-lead",
    });
    expect(out).toEqual({ proposalIds: [], ops: [] });
    expect(store.listProposals()).toEqual([]);
  });

  it("writes nothing for a case-only batch that was not prepared", () => {
    expect(() =>
      executeProposals(deps(), parsed({ proposals: [] }), {
        requestedBy: "x",
      }),
    ).toThrow();
  });
});

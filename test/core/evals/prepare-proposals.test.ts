import { describe, expect, it } from "vitest";
import type { Approval } from "../../../src/core/approval/domain/model/approval.ts";
import type { ListRejectedApprovalsPort } from "../../../src/core/approval/ports/in/list-rejected-approvals.port.ts";
import { ProposalRefusedError } from "../../../src/features/evals/domain/errors/proposal-refused.error.ts";
import type {
  BranchRead,
  CaseChanges,
} from "../../../src/features/evals/domain/model/case-changes.ts";
import {
  type ProposedChange,
  preparedFields,
  rejectedCommitProblem,
} from "../../../src/features/evals/domain/model/proposal.ts";
import type { FindTargetPort } from "../../../src/features/evals/ports/in/find-target.port.ts";
import type { CaseBranchGateway } from "../../../src/features/evals/ports/out/case-branch.gateway.ts";
import type { EvalRunRepository } from "../../../src/features/evals/ports/out/eval-run.repository.ts";
import type { FindTargetQuery } from "../../../src/features/evals/queries/find-target/find-target.query.ts";
import { PrepareProposalsQuery } from "../../../src/features/evals/queries/prepare-proposals/prepare-proposals.query.ts";
import { PrepareProposalsUseCase } from "../../../src/features/evals/queries/prepare-proposals/prepare-proposals.use-case.ts";
import { anApproval } from "../fakes/an-approval.ts";
import { anEvalRun } from "./report-fakes.ts";

const FILE = "agentbus/evals/rubrics/a.md";
const cases: CaseChanges = { branch: "agent/cases", files: [FILE] };
const pinned = { ...cases, commit: "abc" };
const held: BranchRead = {
  commit: "abc",
  changes: [{ path: FILE, oldMode: "000000", newMode: "100644" }],
};

const change = (target: string, run = "r1"): ProposedChange => ({
  target,
  change: "c",
  findings: ["f1"],
  evidenceRuns: [run],
});

const LEADS: Record<string, string> = { worker: "boss", loner: "ops" };

function prepare(
  proposals: ProposedChange[],
  caseChanges?: CaseChanges,
  given: { branch?: BranchRead; rejected?: Approval[] } = {},
) {
  const { branch = held, rejected = [] } = given;
  const targets: FindTargetPort = {
    execute: ({ target }: FindTargetQuery) => {
      const lead = LEADS[target];
      return lead === undefined ? null : { target, lead };
    },
  };
  const runs: Pick<EvalRunRepository, "get"> = {
    get: (id) => (id === "r1" ? anEvalRun(id) : null),
  };
  const gateway: CaseBranchGateway = {
    changes: () => branch,
    contentError: () => null,
  };
  const approvals: ListRejectedApprovalsPort = { execute: () => rejected };
  return new PrepareProposalsUseCase(targets, runs, gateway, approvals).execute(
    new PrepareProposalsQuery(proposals, caseChanges),
  );
}

const rejectedAs = (action: string) =>
  anApproval({ action, args: { caseChanges: pinned }, status: "rejected" });

describe("PrepareProposalsUseCase", () => {
  it("adds leads, the pinned commit and the hash of the payload", () => {
    const batch = prepare([change("worker"), change("loner")], cases);
    const proposals = [
      { ...change("worker"), lead: "boss" },
      { ...change("loner"), lead: "ops" },
    ];
    expect(batch).toEqual({
      proposals,
      caseChanges: pinned,
      ...preparedFields(proposals, pinned),
    });
    expect(batch.leads).toEqual(["boss", "ops"]);
  });

  it("refuses an unknown target, run or a bad branch", () => {
    expect(() => prepare([change("ghost")])).toThrow(ProposalRefusedError);
    expect(() => prepare([change("ghost")])).toThrow(
      "no agent or team 'ghost'",
    );
    expect(() => prepare([change("worker", "r9")])).toThrow("no run r9");
    const unread = () =>
      prepare([], cases, { branch: { error: "cannot read" } });
    expect(unread).toThrow(ProposalRefusedError);
    expect(unread).toThrow("propose_change: cannot read");
  });

  it("refuses a rejected commit sent again as cases alone", () => {
    const again = () =>
      prepare([], cases, { rejected: [rejectedAs("propose_change")] });
    expect(again).toThrow(ProposalRefusedError);
    expect(again).toThrow(rejectedCommitProblem("abc"));
  });

  it("allows that commit with proposals, or when another action was rejected", () => {
    const withProposal = prepare([change("worker")], cases, {
      rejected: [rejectedAs("propose_change")],
    });
    expect(withProposal.caseChanges).toEqual(pinned);
    const other = prepare([], cases, {
      rejected: [rejectedAs("send_message")],
    });
    expect(other.caseChanges).toEqual(pinned);
    expect(other.leads).toEqual([]);
  });
});

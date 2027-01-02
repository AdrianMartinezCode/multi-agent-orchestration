import { describe, expect, it } from "vitest";
import type { Task } from "../../../src/core/task/domain/model/task.ts";
import type { FindTaskChainPort } from "../../../src/core/task/ports/in/find-task-chain.port.ts";
import { ProposeChangesCommand } from "../../../src/features/evals/commands/propose-changes/propose-changes.command.ts";
import { ProposeChangesUseCase } from "../../../src/features/evals/commands/propose-changes/propose-changes.use-case.ts";
import {
  landingInput,
  landingTaskId,
} from "../../../src/features/evals/domain/model/landing-task.ts";
import {
  approvedProposal,
  leadTaskInput,
  type Proposal,
} from "../../../src/features/evals/domain/model/proposal.ts";
import type { ProposalRepository } from "../../../src/features/evals/ports/out/proposal.repository.ts";
import { aTask } from "../fakes/a-task.ts";
import { anAgentSpec } from "../fakes/an-agent-spec.ts";
import { FakeClock } from "../fakes/fake-clock.ts";
import { FakeAgents, SeqIds, TrackedUnitOfWork } from "./report-fakes.ts";

const proposal = {
  target: "worker",
  change: "c",
  findings: ["f1"],
  evidenceRuns: ["r1"],
  lead: "boss",
};
const caseChanges = {
  branch: "agent/cases",
  files: ["agentbus/evals/rubrics/a.md"],
  commit: "abc",
};
const batch = { proposals: [proposal], caseChanges, hash: "h" };
const base = {
  requestedBy: "eval-lead",
  parentTaskId: "t_p",
  replyThread: "chat",
  cause: "m1",
};
const landing = landingTaskId("abc");
const NOW = "1970-01-01T00:00:00.000Z";

/** `cap` is the lead's `maxBudgetUsd`; null for a lead without one. */
function setup(given: { cap?: number | null; stored?: Task[] } = {}) {
  const { cap = 4, stored = [] } = given;
  const added: Proposal[] = [];
  const proposals: Pick<ProposalRepository, "add"> = {
    add: (p) => {
      added.push(p);
    },
  };
  const chains: FindTaskChainPort = {
    execute: ({ id }) => stored.filter((t) => t.id === id),
  };
  const useCase = new ProposeChangesUseCase(
    proposals,
    new FakeAgents([
      anAgentSpec({ id: "boss", ...(cap !== null && { maxBudgetUsd: cap }) }),
    ]),
    chains,
    new SeqIds(),
    new FakeClock(),
    new TrackedUnitOfWork(),
  );
  const propose = (
    prepared: ProposeChangesCommand["batch"] = batch,
    turn: { madeThisTurn?: string[]; budgetLeft?: number } = {},
  ) =>
    useCase.execute(
      new ProposeChangesCommand(
        prepared,
        base,
        true,
        turn.madeThisTurn ?? [],
        turn.budgetLeft === undefined ? {} : { budgetLeft: turn.budgetLeft },
      ),
    );
  return { propose, added };
}

const leadOp = {
  op: "create",
  id: "t_1",
  agent: "boss",
  input: leadTaskInput("u1", proposal),
  ...base,
};

describe("ProposeChangesUseCase", () => {
  it("records each proposal and answers the lead's and the landing task", () => {
    const { propose, added } = setup();
    expect(propose()).toEqual({
      proposalIds: ["u1"],
      landingTask: landing,
      ops: [
        { ...leadOp, budgetUsd: 4 },
        {
          op: "create",
          id: landing,
          agent: "ops",
          input: landingInput(caseChanges, true),
          requestedBy: "human",
          budgetUsd: 5,
        },
      ],
    });
    expect(added).toEqual([
      approvedProposal(proposal, { id: "u1", taskId: "t_1" }, NOW),
    ]);
  });

  it("gives the lead's task what the parent has left, or no budget", () => {
    const only = { proposals: [proposal], hash: "h" };
    const capped = setup().propose(only, { budgetLeft: 2 });
    expect(capped.ops).toEqual([{ ...leadOp, budgetUsd: 2 }]);
    const uncapped = setup({ cap: null }).propose(only);
    expect(uncapped.ops).toStrictEqual([leadOp]);
  });

  it("makes no second landing task for one made this turn", () => {
    const made = setup().propose(batch, { madeThisTurn: [landing] });
    expect(made.ops).toHaveLength(1);
    expect(made).toMatchObject({
      landingTask: landing,
      landingState: "submitted",
    });
  });

  it("makes no second landing task for a stored one and says its state", () => {
    const stored = [aTask({ id: landing, state: "failed" })];
    const made = setup({ stored }).propose();
    expect(made.ops).toHaveLength(1);
    expect(made).toMatchObject({
      landingTask: landing,
      landingState: "failed",
    });
  });

  it("refuses a batch that was not prepared and writes nothing", () => {
    const { propose, added } = setup();
    const { lead: _lead, ...noLead } = proposal;
    expect(() => propose({ proposals: [proposal] })).toThrow(
      "propose_change was not prepared",
    );
    expect(() => propose({ proposals: [noLead], hash: "h" })).toThrow(
      "propose_change was not prepared",
    );
    expect(added).toEqual([]);
  });
});

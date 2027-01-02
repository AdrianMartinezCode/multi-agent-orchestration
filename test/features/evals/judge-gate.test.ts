// The real gate over the real eval-judge (ADR 0162 §5): it may call
// get_eval_item and nothing else, other agents may not call it, and an eval run
// may hand it a task without the judge listing a caller.
import { describe, expect, it } from "vitest";
import type { AgentSpec } from "../../../src/core/agent/domain/model/agent-spec.ts";
import type { GateInput } from "../../../src/core/gate/domain/model/gate-input.ts";
import type { FeatureAction } from "../../../src/features/types.ts";
import { AGENTS } from "../../definitions.ts";
import { prolog } from "../../prolog.ts";
import { loadSpecs } from "../../support/definitions.ts";

const agentsDir = AGENTS;
const specs = loadSpecs(agentsDir);
const spec = (id: string): AgentSpec => {
  const s = specs.find((x) => x.id === id);
  if (!s) throw new Error(`no agent ${id}`);
  return s;
};
const { gate } = prolog(agentsDir);

const feature = (a: Record<string, unknown>) => a as unknown as FeatureAction;
const WORKDIR = "/home/u/repo";
const asJudge = (
  action: GateInput["action"],
  over: Partial<GateInput> = {},
): GateInput => ({
  agent: "eval-judge",
  spec: spec("eval-judge"),
  action,
  workdir: WORKDIR,
  thread: { id: "task:t_1", hops: 0, turns: 0 },
  ...over,
});
const tool = (name: string, input: Record<string, unknown> = {}) =>
  ({ kind: "tool", tool: name, input }) as GateInput["action"];
const item = (agent: string): GateInput => ({
  agent,
  spec: spec(agent),
  action: feature({ kind: "get_eval_item", item: "t_1:overall" }),
  thread: { id: "task:t_1", hops: 0, turns: 0 },
});

describe("get_eval_item", () => {
  it("given eval-judge, when it calls get_eval_item, then allow", async () => {
    const r = await gate.decide(item("eval-judge"));
    expect(r).toMatchObject({ decision: "allow", rule: "get_eval_item/1" });
  });

  it("given scout, when it calls get_eval_item, then deny get_eval_item/1", async () => {
    const r = await gate.decide(item("scout"));
    expect(r).toMatchObject({ decision: "deny", rule: "get_eval_item/1" });
  });
});

describe("what else eval-judge may do", () => {
  it.each([
    ["Read", tool("Read", { file_path: `${WORKDIR}/src/a.ts` })],
    ["Grep", tool("Grep", { pattern: "x", path: `${WORKDIR}/src` })],
    ["Bash", tool("Bash", { command: "ls" })],
    ["send_message", { kind: "send_message", to: "lead", body: "hi" }],
    [
      "create_task",
      { kind: "create_task", agent: "scout", input: "look into it" },
    ],
    [
      "remember",
      feature({ kind: "remember", scope: "role", topic: "t", note: "n" }),
    ],
    [
      "ask_human",
      feature({
        kind: "ask_human",
        question: "Ok?",
        options: [],
        multiple: false,
      }),
    ],
  ] as const)("given a %s, then deny", async (_name, action) => {
    const r = await gate.decide(asJudge(action as GateInput["action"]));
    expect(r.decision).toBe("deny");
  });

  it("given a turn, then allow", async () => {
    const r = await gate.decide(asJudge({ kind: "turn" }));
    expect(r.decision).toBe("allow");
  });

  it("given update_task, then allow: that is how it finishes", async () => {
    const r = await gate.decide(
      asJudge(feature({ kind: "update_task", state: "completed" })),
    );
    expect(r.decision).toBe("allow");
  });
});

describe("who may hand eval-judge a task", () => {
  it("given an eval run, then allow by accepts_tasks/2", async () => {
    const r = await gate.decide({
      agent: "evals:e_1",
      action: { kind: "create_task", agent: "eval-judge", input: "Judge item" },
    });
    expect(r).toMatchObject({ decision: "allow", rule: "accepts_tasks/2" });
  });

  it("given the builder, then deny: the judge lists no caller", async () => {
    const r = await gate.decide({
      agent: "builder",
      spec: spec("builder"),
      action: { kind: "create_task", agent: "eval-judge", input: "Judge it" },
    });
    expect(r).toMatchObject({ decision: "deny", rule: "accepts_tasks/2" });
  });
});

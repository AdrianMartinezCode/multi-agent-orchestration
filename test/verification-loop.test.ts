// Verification-loop workflows (ADR 0119): keys and checks at load, the
// router's note, the loop state derived from a run's subtasks, and the
// `kindView` of `GET /api/workflows/:name`.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { loadWorkflow } from "../src/adapters/definitions/workflows.ts";
import { createApp } from "../src/adapters/http/app.ts";
import { SqliteStore } from "../src/adapters/sqlite/sqlite-store.ts";
import { systemIds } from "../src/adapters/system/ids.ts";
import {
  isStuck,
  type LoopIteration,
  loopIterations,
  loopOutcome,
  parseVerdict,
} from "../src/core/app/queries/verification-loop-runs.ts";
import type { VerificationLoopView } from "../src/core/app/workflows/verification-loop.ts";
import { AgentConfigError } from "../src/core/domain/agent-config/errors.ts";
import {
  loopFiles,
  loopSettings,
} from "../src/core/domain/workflows/kinds/verification-loop.ts";
import { renderRouter } from "../src/core/domain/workflows/router.ts";
import type { Task } from "../src/ports/store/task.ts";
import { systemClock } from "./clock.ts";
import { prolog } from "./prolog.ts";

let root: string;
/** Where `loop()` writes the workflow, below `root`. */
let base = "w";
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "verification-loop-"));
  base = "w";
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

function put(path: string, content: string): void {
  const file = join(root, path);
  mkdirSync(join(file, ".."), { recursive: true });
  writeFileSync(file, content);
}

const file = (name: string, front = "") =>
  put(
    `${base}/${name}.md`,
    `---\nname: ${name}\ndescription: ${name} step\n${front}---\nDo ${name}.\n`,
  );

/** A loop with a maker, two verifiers and a criteria file; `root` adds WORKFLOW.md keys. */
function loop(rootKeys = "", files = true): string {
  put(
    `${base}/WORKFLOW.md`,
    `---\nname: w\ndescription: d\nkind: verification-loop\n${rootKeys}---\nBody.\n`,
  );
  if (files) {
    file(
      "make",
      "agent: builder\nrole: maker\ncriteria: criteria.md\norder: 1\n",
    );
    file(
      "checks",
      "agent: verifier\nrole: verifier\ncheck: executable\norder: 2\n",
    );
    file("review", "agent: reviewer\nrole: verifier\norder: 3\n");
    file("criteria", "order: 4\n");
  }
  return join(root, base);
}

function failure(dir: string): AgentConfigError {
  try {
    loadWorkflow(dir);
  } catch (e) {
    expect(e).toBeInstanceOf(AgentConfigError);
    return e as AgentConfigError;
  }
  throw new Error("loaded");
}

describe("loading a verification loop", () => {
  it("fills in defaults and reads the roles in router order", () => {
    const w = loadWorkflow(loop());
    expect(loopSettings(w)).toEqual({
      maxIterations: 3,
      onExhausted: "escalate",
      protectedPaths: [],
    });
    const { maker, verifiers } = loopFiles(w);
    expect(maker).toEqual({
      file: "make.md",
      role: "maker",
      agent: "builder",
      criteria: "criteria.md",
    });
    expect(verifiers.map((v) => [v.file, v.check])).toEqual([
      ["checks.md", "executable"],
      ["review.md", "model"],
    ]);
  });

  it("reads every root key", () => {
    const w = loadWorkflow(
      loop(
        "max_iterations: 5\non_exhausted: accept-with-findings\nbudget_usd: 2.5\nprotected_paths: [test/**]\n",
      ),
    );
    expect(loopSettings(w)).toEqual({
      maxIterations: 5,
      onExhausted: "accept-with-findings",
      budgetUsd: 2.5,
      protectedPaths: ["test/**"],
    });
  });

  it.each([
    ["max_iterations: 0\n", "max_iterations"],
    ["max_iterations: 6\n", "max_iterations"],
    ["max_iterations: 2.5\n", "max_iterations"],
    ["on_exhausted: retry\n", "on_exhausted"],
    ["budget_usd: -1\n", "budget_usd"],
    ["protected_paths: test\n", "protected_paths"],
  ])("rejects %s", (keys, field) => {
    expect(failure(loop(keys)).field).toBe(field);
  });

  it("rejects a loop key on a sequence", () => {
    put(
      "s/WORKFLOW.md",
      "---\nname: s\ndescription: d\nmax_iterations: 3\n---\n",
    );
    expect(failure(join(root, "s")).field).toBe("max_iterations");
  });

  it("rejects a loop without exactly one maker or without a verifier", () => {
    const dir = loop("", false);
    file("review", "agent: reviewer\nrole: verifier\n");
    expect(failure(dir).message).toMatch(/exactly one file with role: maker/);
    file("make", "agent: builder\nrole: maker\n");
    file("make2", "agent: builder\nrole: maker\n");
    expect(failure(dir).message).toMatch(/found 2/);
    rmSync(join(root, "w"), { recursive: true });
    loop("", false);
    file("make", "agent: builder\nrole: maker\n");
    expect(failure(dir).message).toMatch(
      /at least one file with role: verifier/,
    );
  });

  it.each([
    ["role: judge\nagent: x\n", "role"],
    ["role: verifier\n", "agent"],
    ["role: verifier\nagent: builder\n", "agent"],
    ["agent: x\ncheck: model\n", "check"],
    ["role: verifier\nagent: x\ncheck: vibes\n", "check"],
    ["role: verifier\nagent: x\ncriteria: nope.md\n", "criteria"],
    ["role: verifier\nagent: x\ncriteria: make.md\n", "criteria"],
    ["criteria: criteria.md\n", "criteria"],
  ])("rejects a file with %s", (front, field) => {
    const dir = loop();
    file("extra", front);
    expect(failure(dir).field).toBe(field);
  });

  it("rejects a role below the root", () => {
    const dir = loop();
    put(
      "w/more/deep.md",
      "---\nname: deep\ndescription: d\nagent: x\nrole: verifier\n---\n",
    );
    expect(failure(dir).field).toBe("role");
  });
});

describe("the router note", () => {
  it("tells the lead how to run the loop", () => {
    const w = loadWorkflow(
      loop(
        "max_iterations: 2\non_exhausted: fail\nbudget_usd: 4\nprotected_paths: [test/**]\n",
      ),
    );
    const text = renderRouter(w, "w");
    expect(text).toContain("Kind: verification-loop.");
    expect(text).toContain("## How to run this loop");
    expect(text).toContain(
      "Verifiers: `checks.md` (verifier, executable check), `review.md` (reviewer, model check). At most 2 iterations.",
    );
    expect(text).toContain("`Workflow: w, file: make.md, iteration: <n>/2`");
    expect(text).toContain("`Verdict: pass`");
    expect(text).toContain("the same as the iteration before");
    expect(text).toContain(
      "(on_exhausted: fail): end your turn with the task failed",
    );
    expect(text).toContain("at most $4");
    expect(text).toContain('Say: "Do not change test/**."');
    expect(text.indexOf("## How to run")).toBeLessThan(
      text.indexOf("Read a file with"),
    );
  });

  it("asks the caller by default", () => {
    expect(renderRouter(loadWorkflow(loop()), "w")).toContain(
      "(on_exhausted: escalate): ask your caller",
    );
  });
});

describe("parseVerdict", () => {
  it("reads the first line and the findings by severity", () => {
    expect(
      parseVerdict(
        "Verdict: fail\n- [blocking] src/a.ts:3 — throws (1)\n- [minor] README — stale\nChecked: pnpm test exit 1",
      ),
    ).toEqual({
      verdict: "fail",
      findings: [
        { severity: "blocking", text: "src/a.ts:3 — throws (1)" },
        { severity: "minor", text: "README — stale" },
      ],
    });
  });

  it("takes only tagged items when there are any, not the evidence lists below", () => {
    // From the first real verify-change run: a pass with one minor finding,
    // then a criteria list whose bullets are evidence, not findings.
    const result = [
      "Verdict: pass",
      "",
      "No blocking findings. The change does what the criteria ask.",
      "",
      "- [minor] `test/workflows.test.ts:581`: the test reads the real folders. (criterion 5)",
      "",
      "**How the change meets each criterion**",
      "1. Met. The name line gains the kind.",
      "- `pnpm check` exit 0, 1964 tests",
      "- typecheck clean",
    ].join("\n");
    expect(parseVerdict(result)).toEqual({
      verdict: "pass",
      findings: [
        {
          severity: "minor",
          text: "`test/workflows.test.ts:581`: the test reads the real folders. (criterion 5)",
        },
      ],
    });
  });

  it("takes the first run of untagged items: blocking on a fail, minor on a pass", () => {
    const fail =
      "**Verdict**: `2 findings`\nFindings:\n- a.ts:1 throws\n- b.ts:2 leaks\nChecked:\n- pnpm test";
    expect(parseVerdict(fail).findings).toEqual([
      { severity: "blocking", text: "a.ts:1 throws" },
      { severity: "blocking", text: "b.ts:2 leaks" },
    ]);
    const pass = "Verdict: pass\n- naming could be clearer";
    expect(parseVerdict(pass).findings).toEqual([
      { severity: "minor", text: "naming could be clearer" },
    ]);
  });

  it.each([
    ["Verdict: pass", "pass"],
    ["**Verdict**: PASSED", "pass"],
    ["verdict: unknown — no branch", "unknown"],
    ["**Verdict**: `no findings`", "pass"],
    ["**Verdict**: `2 findings`, one blocks merging", "fail"],
    ["**Verdict**: `0 findings`", "pass"],
    ["Looks good to me", "unknown"],
    ["", "unknown"],
  ])("reads %j as %s", (text, verdict) => {
    expect(parseVerdict(text).verdict).toBe(verdict);
  });
});

/** Subtasks for the derivation, without a store. */
let seq = 0;
function sub(
  agent: string,
  head: string,
  state: Task["state"] = "completed",
  result?: string,
): Task {
  seq += 1;
  return {
    id: `t_${seq}`,
    agent,
    requestedBy: "lead",
    thread: `task:t_${seq}`,
    input: `${head}\n\nDo it`,
    state,
    ...(result !== undefined && { result }),
    costUsd: 0,
    createdAt: "",
    updatedAt: "",
  };
}

describe("loop iterations", () => {
  const files = {
    maker: { file: "make.md", role: "maker" as const, agent: "builder" },
    verifiers: [
      {
        file: "checks.md",
        role: "verifier" as const,
        agent: "verifier",
        check: "executable" as const,
      },
      {
        file: "review.md",
        role: "verifier" as const,
        agent: "reviewer",
        check: "model" as const,
      },
    ],
  };
  const H = (f: string, n?: number) =>
    `Workflow: w, file: ${f}${n ? `, iteration: ${n}/3` : ""}`;

  it("groups maker and verifier tasks by the iteration they name, with the findings diff", () => {
    const its = loopIterations(
      [
        sub("builder", H("make.md", 1)),
        sub(
          "verifier",
          H("checks.md", 1),
          "completed",
          "Verdict: fail\n- [blocking] test fails",
        ),
        sub(
          "reviewer",
          H("review.md", 1),
          "completed",
          "Verdict: fail\n- [blocking] a.ts:1 wrong\n- [minor] style",
        ),
        sub("builder", H("make.md", 2)),
        sub("verifier", H("checks.md", 2), "completed", "Verdict: pass"),
        sub(
          "reviewer",
          H("review.md", 2),
          "completed",
          "Verdict: fail\n- [blocking] a.ts:1 wrong",
        ),
        sub("builder", H("make.md", 3), "working"),
      ],
      files,
    );
    expect(its.map((i) => [i.n, i.verdict, i.verifiers.length])).toEqual([
      [1, "fail", 2],
      [2, "fail", 2],
      [3, "pending", 0],
    ]);
    expect(its[0]?.blocking).toEqual(["test fails", "a.ts:1 wrong"]);
    expect(its[1]?.diff).toEqual({ new: 0, resolved: 1, persisting: 1 });
    expect(its[2]?.maker?.state).toBe("working");
  });

  it("counts iterations from maker tasks when the header names none, and matches by agent", () => {
    const its = loopIterations(
      [
        sub("scout", "Workflow: w\nmap"),
        sub("builder", "Workflow: w, file: make.md"),
        sub(
          "reviewer",
          "Workflow: w",
          "completed",
          "**Verdict**: `1 findings`\n- `a.ts:2` off by one",
        ),
        sub("builder", "Workflow: w, file: make.md"),
        sub("reviewer", "Workflow: w", "working"),
        sub("verifier", "Workflow: w", "failed"),
      ],
      files,
    );
    expect(its.map((i) => i.n)).toEqual([1, 2]);
    expect(its[0]?.verdict).toBe("fail");
    expect(its[1]?.verifiers.map((v) => v.verdict)).toEqual([
      undefined,
      "unknown",
    ]);
    expect(its[1]?.verdict).toBe("pending");
    expect(its[1]?.verifiers[0]?.file).toBe("review.md");
  });

  it("lets a verifier asked again in the same iteration replace its last check", () => {
    const its = loopIterations(
      [
        sub("builder", H("make.md", 1)),
        sub("verifier", H("checks.md", 1), "failed"),
        sub("reviewer", H("review.md", 1), "completed", "Verdict: pass"),
        sub("verifier", H("checks.md", 1), "completed", "Verdict: pass"),
      ],
      files,
    );
    expect(its[0]?.verifiers.map((v) => v.verdict)).toEqual(["pass", "pass"]);
    expect(its[0]?.verdict).toBe("pass");
  });

  const it_ = (
    n: number,
    verdict: LoopIteration["verdict"],
    blocking: string[] = [],
  ): LoopIteration => ({
    n,
    verifiers: [],
    verdict,
    blocking,
    diff: { new: 0, resolved: 0, persisting: 0 },
  });

  it("is stuck when two iterations in a row fail on the same findings", () => {
    expect(isStuck([it_(1, "fail", ["A b"]), it_(2, "fail", ["a  B."])])).toBe(
      true,
    );
    expect(isStuck([it_(1, "fail", ["a"]), it_(2, "fail", ["a", "c"])])).toBe(
      false,
    );
    expect(
      isStuck([
        it_(1, "fail", ["a"]),
        it_(2, "fail", ["a"]),
        it_(3, "pending"),
      ]),
    ).toBe(false);
    expect(isStuck([it_(1, "fail", []), it_(2, "fail", [])])).toBe(false);
  });

  it.each([
    ["working", [it_(1, "fail", ["a"])], "running"],
    ["working", [it_(1, "fail", ["a"]), it_(2, "pass")], "running"],
    ["completed", [it_(1, "fail", ["a"]), it_(2, "pass")], "passed"],
    ["completed", [it_(1, "fail", ["a"]), it_(2, "fail", ["b"])], "accepted"],
    [
      "working",
      [it_(1, "fail", ["a"]), it_(2, "fail", ["b"]), it_(3, "fail", ["c"])],
      "exhausted",
    ],
    [
      "input-required",
      [it_(1, "fail", ["a"]), it_(2, "fail", ["b"]), it_(3, "fail", ["c"])],
      "escalated",
    ],
    ["working", [it_(1, "fail", ["a"]), it_(2, "fail", ["a"])], "stuck"],
    [
      "input-required",
      [it_(1, "fail", ["a"]), it_(2, "fail", ["a"])],
      "escalated",
    ],
    ["completed", [it_(1, "unknown")], "accepted"],
    ["completed", [it_(1, "pending")], "accepted"],
    ["failed", [it_(1, "fail", ["a"])], "failed"],
    ["canceled", [], "canceled"],
    ["working", [], "running"],
  ] as const)("a %s run with %j is %s", (state, its, outcome) => {
    expect(loopOutcome(state, [...its], 3)).toBe(outcome);
  });
});

describe("GET /api/workflows/:name for a loop", () => {
  const TOKEN = "test-token";
  let store: SqliteStore;

  beforeEach(() => {
    store = new SqliteStore(join(root, "agents.db"));
    for (const id of ["lead", "builder", "reviewer", "verifier"]) {
      put(`agents/${id}/agent.md`, "---\nmodel: default\n---\nPrompt.\n");
    }
    put(
      "teams/dev/team.md",
      "---\nname: Dev\ndescription: d\nlead: lead\nmembers: [builder, reviewer, verifier]\nworkflows: [w]\n---\nCharter.\n",
    );
    base = "workflows/w";
    loop();
  });
  afterEach(() => store.close());

  it("carries the settings, files and each run's iterations and chip", async () => {
    const agentsDir = join(root, "agents");
    const app = createApp({
      ids: systemIds,
      clock: systemClock,
      store,
      agentsDir,
      token: TOKEN,
      port: 7777,
      ...prolog(agentsDir),
    });
    const runTask = store.tasks.create({
      agent: "lead",
      requestedBy: "human",
      input: "Workflow: w\n\nAdd a flag",
    });
    store.tasks.setState(runTask.id, "working");
    const child = (agent: string, head: string, result?: string) => {
      const c = store.tasks.create({
        agent,
        requestedBy: "lead",
        parentTaskId: runTask.id,
        input: `${head}\n\nDo it`,
      });
      store.tasks.setState(c.id, "working");
      if (result) store.tasks.setState(c.id, "completed", { result });
    };
    child("builder", "Workflow: w, file: make.md, iteration: 1/3", "Branch b");
    child(
      "verifier",
      "Workflow: w, file: checks.md, iteration: 1/3",
      "Verdict: fail\n- [blocking] tests fail",
    );
    child(
      "reviewer",
      "Workflow: w, file: review.md, iteration: 1/3",
      "Verdict: pass",
    );
    child("builder", "Workflow: w, file: make.md, iteration: 2/3", "Branch b");
    child("verifier", "Workflow: w, file: checks.md, iteration: 2/3");

    const res = await app.request("http://127.0.0.1:7777/api/workflows/w", {
      headers: { authorization: `Bearer ${TOKEN}` },
    });
    expect(res.status).toBe(200);
    const body = (await res.json()) as {
      kind: string;
      runs: { step?: string; stepIndex?: number; steps: number }[];
      kindView: VerificationLoopView;
    };
    // The runs table's chip comes from the loop, not from root files (ADR 0123).
    expect(body.runs[0]).toMatchObject({
      step: "verify",
      stepIndex: 2,
      steps: 3,
    });
    expect(body.kind).toBe("verification-loop");
    expect(body.kindView.settings.maxIterations).toBe(3);
    expect(body.kindView.maker.agent).toBe("builder");
    expect(body.kindView.verifiers.map((v) => v.agent)).toEqual([
      "verifier",
      "reviewer",
    ]);
    const [r] = body.kindView.runs;
    expect(r).toMatchObject({
      task: runTask.id,
      outcome: "running",
      chip: "verify 2/3",
      maxIterations: 3,
    });
    expect(r?.iterations.map((i) => i.verdict)).toEqual(["fail", "pending"]);
    expect(r?.iterations[0]?.blocking).toEqual(["tests fail"]);
  });
});

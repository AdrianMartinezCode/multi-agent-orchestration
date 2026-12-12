// Golden equivalence for the paths phase 1b moves onto the chain (ADR 0128,
// 0129): code tools, capability tools, the external task API and the Claude
// Code hook (HTTP and SDK). Recorded from the code before they moved; it must
// match after. Re-record (GOLDEN_RECORD=1) only on a deliberate behaviour
// change; without the flag a missing `golden-paths.json` fails the test.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, expect, it } from "vitest";
import { runTool } from "../../src/core/app/act.ts";
import type { CapabilitySession } from "../../src/adapters/capabilities/session.ts";
import type { AgentTool } from "../../src/agent-code.ts";
import type { GateResult } from "../../src/core/domain/types.ts";
import type { GateInput } from "../../src/ports/gate.ts";
import {
  cancelTask,
  createTask,
  replyTask,
  TaskError,
} from "../../src/core/app/task-service.ts";
import { ALLOW, ASK, DENY, T, World } from "./world.ts";

const world = new World();
afterAll(() => world.cleanup());
const file = join(import.meta.dirname, "golden-paths.json");
const PASS: GateResult = { decision: "allow", rule: "agentbus_tool/1" };

/** The gate input without the spec, which carries temp paths and the prompt. */
const shown = (inputs: GateInput[]) =>
  inputs.map(({ spec, ...rest }) => ({ ...rest, spec: spec?.id }));

const runs: unknown[] = [];
const tools = new Map<string, AgentTool>([
  [
    "greet",
    {
      name: "greet",
      run: async (args: Record<string, unknown>) => {
        runs.push(["greet", args]);
        return { hello: args.name };
      },
    } as unknown as AgentTool,
  ],
  [
    "boom",
    {
      name: "boom",
      run: async () => {
        runs.push(["boom"]);
        throw new Error("kaput");
      },
    } as unknown as AgentTool,
  ],
]);
const capabilities = {
  has: (name: string) => name === "mcp__web__fetch",
  call: async (name: string, args: Record<string, unknown>) => {
    runs.push([name, args]);
    return "page text";
  },
} as unknown as CapabilitySession;

/** A code or capability tool on the native path. */
async function native(
  name: string,
  args: Record<string, unknown>,
  gate: GateResult,
) {
  const { ctx, gateInputs, audit } = world.context(gate);
  runs.length = 0;
  const outcome = await runTool(
    { id: "c1", name, args },
    { ...ctx, tools, capabilities },
  );
  return {
    call: { path: "native", name, args, gate: gate.rule },
    outcome,
    audit,
    gate: shown(gateInputs),
    runs: [...runs],
    outgoing: ctx.outgoing,
    taskOps: ctx.taskOps,
  };
}

/** A task-service call; a thrown TaskError is recorded with its code. */
async function external(
  name: string,
  gate: GateResult,
  call: (deps: ReturnType<World["taskDeps"]>["deps"]) => Promise<unknown>,
) {
  const { deps, gateInputs, audit } = world.taskDeps(gate);
  let returned: unknown;
  try {
    returned = { task: await call(deps) };
  } catch (err) {
    if (!(err instanceof TaskError)) throw err;
    returned = { error: err.message, code: err.code };
  }
  return {
    call: { path: "external", name, gate: gate.rule },
    returned,
    audit,
    gate: shown(gateInputs),
  };
}

/** A Claude Code tool call through `decideToolUse`, as the HTTP hook and the SDK runner make it. */
async function hook(path: "hook" | "sdk", tool: string, gate: GateResult) {
  const input = { command: "ls" };
  const r = await world.hook(gate, tool, input, path);
  return {
    call: { path, tool, input, gate: gate.rule },
    reply: r.reply,
    audit: r.audit,
    gate: shown(r.gateInputs),
    steps: r.turn.steps,
    events: r.events,
  };
}

const ext = "external:cli";

async function record(): Promise<unknown[]> {
  const got: unknown[] = [];
  for (const gate of [ALLOW, DENY, ASK]) {
    got.push(await native("greet", { name: "Ada" }, gate));
    got.push(await native("mcp__web__fetch", { url: "https://x.test" }, gate));
  }
  got.push(await native("boom", {}, ALLOW));
  for (const gate of [ALLOW, DENY]) {
    got.push(
      await external("createTask", gate, (deps) =>
        createTask(deps, ext, { agent: "writer", input: "Write it" }),
      ),
    );
  }
  got.push(
    await external("createTask", ALLOW, (deps) =>
      createTask(deps, ext, { agent: "team:docs", input: "Docs please" }),
    ),
  );
  for (const gate of [DENY, ALLOW]) {
    got.push(
      await external("replyTask", gate, (deps) =>
        replyTask(deps, "lead", T.child, "README.md"),
      ),
    );
  }
  for (const gate of [DENY, ALLOW]) {
    got.push(
      await external("cancelTask", gate, (deps) =>
        cancelTask(deps, "lead", T.open),
      ),
    );
  }
  for (const path of ["hook", "sdk"] as const) {
    for (const gate of [ALLOW, DENY, ASK, PASS]) {
      got.push(await hook(path, "Bash", gate));
    }
  }
  return got;
}

/** Strips what changes between runs: temp paths, generated ids, times. */
function normalise(value: unknown): unknown {
  let text = JSON.stringify(value).replaceAll(world.root, "<root>");
  world.triggers.forEach((m, i) => {
    text = text.replaceAll(m.id, `<msg${i}>`);
  });
  text = text
    .replace(/\d{4}-\d\d-\d\d[T ][\d:.]+Z?/g, "<time>")
    .replace(/"(\w*[aA]t|ts|time)":\d{9,}/g, '"$1":"<time>"')
    .replace(/\bt_[0-9a-f]{8}\b/g, "<task>")
    .replace(/\b[0-9a-f]{8}\b/g, "<hex>");
  return JSON.parse(text);
}

it("every moved path matches the golden record", async () => {
  const actual = normalise(await record());
  if (process.env.GOLDEN_RECORD === "1") {
    writeFileSync(file, `${JSON.stringify(actual, null, 2)}\n`);
  }
  expect(
    existsSync(file),
    "golden-paths.json is missing; record it from the pre-1b code with GOLDEN_RECORD=1",
  ).toBe(true);
  expect(actual).toEqual(JSON.parse(readFileSync(file, "utf8")));
});

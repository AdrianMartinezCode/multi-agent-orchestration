import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FsAgent as Agent } from "../src/adapters/definitions/agents.ts";
import {
  loadAgentCode,
  loadAgentTools,
} from "../src/adapters/definitions/agent-code.ts";
import { AgentConfigError } from "../src/core/domain/agent-config/errors.ts";
import { Harness, lastToolResult, text, toolCall } from "./harness.ts";

let h: Harness;
beforeEach(() => {
  h = new Harness();
});
afterEach(() => h.cleanup());

const LOOKUP = `{
  name: "lookup",
  description: "Look up a ticket by id",
  parameters: { type: "object", properties: { id: { type: "string" } }, required: ["id"] },
  run: (args, ctx) => \`ticket \${args.id} for \${ctx.agent} in \${ctx.thread}\`,
}`;

/** Writes `agents/<id>/agent.ts` exporting these tools (as source text). */
function writeCode(dir: string, tools: string[] | string, bump = 0) {
  const body = Array.isArray(tools)
    ? `export default { tools: [${tools.join(", ")}] };\n`
    : tools;
  // A changed size busts the import cache, like an edit would.
  writeFileSync(join(dir, "agent.ts"), body + " ".repeat(bump));
}

describe("agent.ts tools (ADR 0082)", () => {
  it("loads none without agent.ts", async () => {
    const dir = h.writeAgent("planner", []);
    expect((await loadAgentTools(dir)).size).toBe(0);
    const { spec } = await new Agent({ dir }).loadWithCode();
    expect(spec).not.toHaveProperty("tools");
  });

  it("puts the tools' data in the spec, risky only when set", async () => {
    const dir = h.writeAgent("planner", []);
    writeCode(dir, [
      LOOKUP,
      `{ name: "file_ticket", description: "File one", parameters: { type: "object" }, risky: true, run: () => ({ ok: true }) }`,
    ]);
    const { spec, tools } = await new Agent({ dir }).loadWithCode();
    expect([...tools.keys()]).toEqual(["lookup", "file_ticket"]);
    expect(spec.tools).toEqual([
      {
        name: "lookup",
        description: "Look up a ticket by id",
        parameters: expect.objectContaining({ required: ["id"] }),
      },
      {
        name: "file_ticket",
        description: "File one",
        parameters: { type: "object" },
        risky: true,
      },
    ]);
  });

  it("reads an edited agent.ts on the next load", async () => {
    const dir = h.writeAgent("planner", []);
    writeCode(dir, [LOOKUP]);
    expect([...(await loadAgentTools(dir)).keys()]).toEqual(["lookup"]);
    writeCode(dir, [LOOKUP.replace('"lookup"', '"find"')], 3);
    expect([...(await loadAgentTools(dir)).keys()]).toEqual(["find"]);
  });

  it.each([
    [
      "a bad name",
      `{ name: "Bad-Name", description: "d", parameters: { type: "object" }, run() {} }`,
      /name matching/,
    ],
    [
      "a built-in name",
      `{ name: "send_message", description: "d", parameters: { type: "object" }, run() {} }`,
      /'send_message' is a built-in tool/,
    ],
    [
      "no description",
      `{ name: "x", description: " ", parameters: { type: "object" }, run() {} }`,
      /'x' needs a description/,
    ],
    [
      "parameters without type object",
      `{ name: "x", description: "d", parameters: { type: "string" }, run() {} }`,
      /JSON Schema with type: "object"/,
    ],
    [
      "a risky that is not a boolean",
      `{ name: "x", description: "d", parameters: { type: "object" }, risky: "yes", run() {} }`,
      /risky must be true or false/,
    ],
    [
      "no run",
      `{ name: "x", description: "d", parameters: { type: "object" } }`,
      /'x' needs a run function/,
    ],
  ])("rejects a tool with %s", async (_, tool, message) => {
    const dir = h.writeAgent("planner", []);
    writeCode(dir, [tool]);
    const error = await loadAgentTools(dir).catch((e) => e);
    expect(error).toBeInstanceOf(AgentConfigError);
    expect(error.field).toBe("tools");
    expect(error.message).toContain(join(dir, "agent.ts"));
    expect(error.message).toMatch(message);
  });

  it("rejects a tool defined twice, a file that does not load, and no default export", async () => {
    const dir = h.writeAgent("planner", []);
    writeCode(dir, [LOOKUP, LOOKUP]);
    await expect(loadAgentTools(dir)).rejects.toThrow(
      /'lookup' is defined twice/,
    );
    writeCode(dir, "export default {;\n", 1);
    await expect(loadAgentTools(dir)).rejects.toThrow(
      /agent.ts: does not load/,
    );
    writeCode(dir, "export const x = 1;\n", 2);
    await expect(loadAgentTools(dir)).rejects.toThrow(/must default-export/);
  });

  it("offers the tools to a native agent's model and runs an allowed call", async () => {
    const { runner, fake } = h.setup({
      planner: [[toolCall("lookup", { id: "7" })], [text("done")]],
    });
    writeCode(join(h.root, "agents", "planner"), [LOOKUP]);
    h.fromHuman("planner", "check ticket 7");
    await runner.runOnce();

    const [first, second] = fake("planner").requests;
    expect(first?.tools?.map((t) => t.name)).toContain("lookup");
    expect(first?.tools?.find((t) => t.name === "lookup")).not.toHaveProperty(
      "run",
    );
    expect(lastToolResult(second?.messages ?? [])).toBe(
      "ticket 7 for planner in t1",
    );
    const audit = h.store.log().find((r) => r.type === "audit");
    expect(audit).toMatchObject({
      entry: {
        agent: "planner",
        action: "tool:lookup",
        args: { id: "7" },
        decision: "allow",
        rule: "own_tool/2",
      },
    });
  });

  it("reports a throwing tool to the model and goes on", async () => {
    const { runner, fake } = h.setup({
      planner: [[toolCall("boom", {})], [text("done")]],
    });
    writeCode(join(h.root, "agents", "planner"), [
      `{ name: "boom", description: "d", parameters: { type: "object" }, run() { throw new Error("no service"); } }`,
    ]);
    const trigger = h.fromHuman("planner", "go");
    await runner.runOnce();
    expect(lastToolResult(fake("planner").requests[1]?.messages ?? [])).toBe(
      "error: no service",
    );
    expect(h.store.get(trigger.id)?.status).toBe("done");
  });

  it("fails the turn of an agent whose agent.ts is broken", async () => {
    const { runner } = h.setup({ planner: [[text("never")]] });
    writeCode(join(h.root, "agents", "planner"), [`{ name: "x" }`]);
    const trigger = h.fromHuman("planner", "go");
    await runner.runOnce();
    expect(h.store.get(trigger.id)?.lastError).toMatch(
      /agent.ts.*needs a description/,
    );
  });
});

describe("agent.ts hooks (ADR 0084)", () => {
  const planner = () => join(h.root, "agents", "planner");

  it("adds the context text to a native agent's system message, per turn", async () => {
    const { runner, fake } = h.setup({ planner: [[text("ok")]] });
    writeCode(
      planner(),
      'export default { context: (t) => "asked by " + t.from + ": " + t.body.length + " chars, thread " + t.thread };\n',
    );
    h.fromHuman("planner", "hello");
    await runner.runOnce();
    const system = fake("planner").requests[0]?.messages[0]?.content ?? "";
    expect(system).toMatch(/## Context\nasked by human: 5 chars, thread t1$/);
  });

  it("releases the turn when context throws, and rejects a hook that is not a function", async () => {
    const { runner } = h.setup({ planner: [[text("never")]] });
    writeCode(
      planner(),
      'export default { context: () => { throw new Error("db down"); } };\n',
    );
    const trigger = h.fromHuman("planner", "go");
    await runner.runOnce();
    expect(h.store.get(trigger.id)).toMatchObject({
      status: "queued",
      lastError: "db down",
    });
    writeCode(planner(), 'export default { afterTurn: "later" };\n', 1);
    await expect(loadAgentCode(planner())).rejects.toThrow(
      /"afterTurn" must be a function/,
    );
  });

  it("calls afterTurn with the result; a throw there changes nothing", async () => {
    const { runner } = h.setup({
      planner: [[text("first")], [text("second")]],
    });
    writeCode(
      planner(),
      'import { writeFileSync } from "node:fs";\nimport { join } from "node:path";\nexport default { afterTurn: (r, t) => writeFileSync(join(t.dir, "after.json"), JSON.stringify({ ...r, messageId: t.messageId })) };\n',
    );
    const first = h.fromHuman("planner", "go");
    await runner.runOnce();
    expect(
      JSON.parse(readFileSync(join(planner(), "after.json"), "utf8")),
    ).toEqual({ status: "done", output: "first", messageId: first.id });

    writeCode(
      planner(),
      'export default { afterTurn: () => { throw new Error("hook broke"); } };\n',
      2,
    );
    const stderr = vi.spyOn(process.stderr, "write").mockReturnValue(true);
    const second = h.fromHuman("planner", "again");
    await runner.runOnce();
    expect(h.store.get(second.id)?.status).toBe("done");
    expect(String(stderr.mock.calls.at(-1)?.[0])).toMatch(
      /afterTurn: agents\/planner: hook broke/,
    );
    stderr.mockRestore();
  });
});

// An agent's own rules, agents/<id>/rules/*.pl, restrict-only (ADR 0083).
import {
  mkdirSync,
  mkdtempSync,
  rmSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { FsAgent as Agent } from "../src/adapters/definitions/agents.ts";
import type { Action } from "../src/core/domain/types.ts";
import type { GateInput } from "../src/ports/gate.ts";
import { mem } from "./gate.cases.ts";
import { prolog } from "./prolog.ts";

let root: string;
let agentsDir: string;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "agent-rules-"));
  agentsDir = join(root, "agents");
  write(
    "builder",
    "agent.md",
    '---\nrunner: claude-cli\nworkspace: repo\nbash: [git]\ncan_message: [scout]\naccepts_tasks_from: ["*"]\n---\nBuild.\n',
  );
  write(
    "scout",
    "agent.md",
    '---\nrunner: claude-cli\nworkspace: repo\nbash: [git]\ncan_message: [builder]\naccepts_tasks_from: ["*"]\n---\nLook.\n',
  );
  vi.spyOn(process.stderr, "write").mockImplementation(() => true);
});

afterEach(() => {
  vi.restoreAllMocks();
  rmSync(root, { recursive: true, force: true });
});

function write(agent: string, file: string, text: string) {
  const path = join(agentsDir, agent, file);
  mkdirSync(join(path, ".."), { recursive: true });
  writeFileSync(path, text);
}

const rules = (agent: string, text: string, file = "own.pl") =>
  write(agent, join("rules", file), text);

const input = (
  agent: string,
  action: GateInput["action"],
  over = {},
): GateInput => ({
  agent,
  action,
  spec: new Agent({ dir: join(agentsDir, agent) }).load(),
  workdir: join(root, "work"),
  ...over,
});

const bash = (command: string): Action => ({
  kind: "tool",
  tool: "Bash",
  input: { command },
});
const send = (to: string): Action => ({ kind: "send_message", to, body: "x" });
const task = (agent: string): Action => ({
  kind: "create_task",
  agent,
  input: "do it",
});

const PUSH =
  "restrict(tool(_, bash(_, Cmd)), deny, no_push) :- sub_atom(Cmd, 0, _, _, 'git push').\n";

describe("agent rules (ADR 0083)", () => {
  it("tighten an allowed action, named after the agent, and leave other agents alone", async () => {
    rules("builder", PUSH);
    const { gate } = prolog(agentsDir);
    await expect(gate(input("builder", bash("git push")))).resolves.toEqual({
      decision: "deny",
      rule: "builder:no_push",
    });
    await expect(gate(input("builder", bash("git status")))).resolves.toEqual({
      decision: "allow",
      rule: "bash_allowed/2",
    });
    await expect(gate(input("scout", bash("git push")))).resolves.toEqual({
      decision: "allow",
      rule: "bash_allowed/2",
    });
  });

  it("can forbid project notes but keep role notes (ADR 0125)", async () => {
    rules("builder", "restrict(remember(project), deny, no_project_notes).\n");
    const { gate } = prolog(agentsDir);
    const remember = (scope: "role" | "project") =>
      mem({ kind: "remember", note: "n", scope, topic: "t" });
    await expect(gate(input("builder", remember("project")))).resolves.toEqual({
      decision: "deny",
      rule: "builder:no_project_notes",
    });
    await expect(gate(input("builder", remember("role")))).resolves.toEqual({
      decision: "allow",
      rule: "remember_own/1",
    });
  });

  it("can keep a capability to some targets: the browser on local pages only (ADR 0100)", async () => {
    write(
      "builder",
      "agent.md",
      "---\nrunner: claude-cli\nworkspace: repo\ncapabilities: [browser]\n---\nBuild.\n",
    );
    rules(
      "builder",
      [
        "restrict(tool(_, capability(browser, browser_navigate, URL)), deny, local_pages_only) :-",
        "    \\+ sub_atom(URL, 0, _, _, 'http://localhost'),",
        "    \\+ sub_atom(URL, 0, _, _, 'http://127.0.0.1').",
        "",
      ].join("\n"),
    );
    const go = (url: string): Action => ({
      kind: "tool",
      tool: "mcp__browser__browser_navigate",
      input: { url },
    });
    const { gate } = prolog(agentsDir);
    await expect(
      gate(input("builder", go("http://localhost:5173/"))),
    ).resolves.toEqual({ decision: "allow", rule: "capability_allowed/2" });
    await expect(
      gate(input("builder", go("https://example.com"))),
    ).resolves.toEqual({ decision: "deny", rule: "builder:local_pages_only" });
  });

  it("can ask, and a grant approves that ask", async () => {
    rules(
      "builder",
      "restrict(create_task(_, _), ask, ask_before_delegating).\n",
    );
    await expect(
      prolog(agentsDir).gate(input("builder", task("scout"))),
    ).resolves.toEqual({
      decision: "ask",
      rule: "builder:ask_before_delegating",
    });
    await expect(
      prolog(agentsDir, { granted: () => true }).gate(
        input("builder", task("scout")),
      ),
    ).resolves.toEqual({ decision: "allow", rule: "approved/0" });
  });

  it("add up across files: each rules file keeps its clauses (ADR 0087)", async () => {
    // Its own agent id: the engine and its rules modules outlive one test.
    write(
      "multi",
      "agent.md",
      '---\nrunner: claude-cli\nworkspace: repo\nbash: [git]\naccepts_tasks_from: ["*"]\n---\nWork.\n',
    );
    rules("multi", PUSH, "push.pl");
    rules(
      "multi",
      "restrict(create_task(_, _), deny, no_delegation).\n",
      "tasks.pl",
    );
    const { gate } = prolog(agentsDir);
    await expect(gate(input("multi", bash("git push")))).resolves.toEqual({
      decision: "deny",
      rule: "multi:no_push",
    });
    await expect(gate(input("multi", task("scout")))).resolves.toEqual({
      decision: "deny",
      rule: "multi:no_delegation",
    });
  });

  it("never loosen: an allow for a denied send changes nothing", async () => {
    rules("builder", "restrict(send(_), allow, let_me).\n");
    await expect(
      prolog(agentsDir).gate(input("builder", send("lead"))),
    ).resolves.toEqual({ decision: "deny", rule: "can_message/2" });
  });

  it("take the strictest answer; an unknown decision or an error is deny", async () => {
    const { gate } = prolog(agentsDir);
    rules(
      "builder",
      "restrict(send(_), ask, a).\nrestrict(send(_), deny, b).\n",
    );
    await expect(gate(input("builder", send("scout")))).resolves.toEqual({
      decision: "deny",
      rule: "builder:b",
    });
    rules("builder", "restrict(send(_), maybe, odd).\n", "own.pl");
    await expect(gate(input("builder", send("scout")))).resolves.toEqual({
      decision: "deny",
      rule: "builder:odd",
    });
    rules("builder", "restrict(send(_), deny, x) :- no_such_thing.\n");
    await expect(gate(input("builder", send("scout")))).resolves.toEqual({
      decision: "deny",
      rule: "builder:rules_error",
    });
  });

  it("see the shared facts, such as a tainted thread", async () => {
    rules("builder", "restrict(send(_), ask, outside_content) :- tainted.\n");
    const { gate } = prolog(agentsDir);
    const thread = { id: "t1", hops: 0, turns: 0, tainted: false };
    await expect(
      gate(input("builder", send("scout"), { thread })),
    ).resolves.toEqual({ decision: "allow", rule: "can_message/2" });
    await expect(
      gate(
        input("builder", send("scout"), {
          thread: { ...thread, tainted: true },
        }),
      ),
    ).resolves.toEqual({ decision: "ask", rule: "builder:outside_content" });
  });

  it("reload on change: an edit applies, a removed file or folder stops applying", async () => {
    const { gate } = prolog(agentsDir);
    rules("builder", PUSH);
    rules("builder", "restrict(send(_), deny, quiet).\n", "quiet.pl");
    await expect(gate(input("builder", send("scout")))).resolves.toMatchObject({
      rule: "builder:quiet",
    });
    rules("builder", "restrict(send(_), ask, quieter).\n", "quiet.pl");
    await expect(gate(input("builder", send("scout")))).resolves.toMatchObject({
      rule: "builder:quieter",
    });
    unlinkSync(join(agentsDir, "builder", "rules", "quiet.pl"));
    await expect(gate(input("builder", send("scout")))).resolves.toEqual({
      decision: "allow",
      rule: "can_message/2",
    });
    await expect(
      gate(input("builder", bash("git push"))),
    ).resolves.toMatchObject({
      rule: "builder:no_push",
    });
    rmSync(join(agentsDir, "builder", "rules"), { recursive: true });
    await expect(gate(input("builder", bash("git push")))).resolves.toEqual({
      decision: "allow",
      rule: "bash_allowed/2",
    });
  });

  it("a file that does not load fails that agent's decisions only, until fixed", async () => {
    const { gate } = prolog(agentsDir);
    rules("builder", "restrict(send(_), deny, \n");
    const error = { decision: "deny", rule: "rules_error/0" };
    await expect(gate(input("builder", send("scout")))).resolves.toEqual(error);
    await expect(gate(input("builder", { kind: "turn" }))).resolves.toEqual(
      error,
    );
    await expect(gate(input("scout", send("builder")))).resolves.toEqual({
      decision: "allow",
      rule: "can_message/2",
    });
    rules("builder", PUSH);
    await expect(gate(input("builder", send("scout")))).resolves.toEqual({
      decision: "allow",
      rule: "can_message/2",
    });
  });
});

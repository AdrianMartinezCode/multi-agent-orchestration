// Fixture agents and one team `t` (lead `lead`, member `builder`; `other` is in
// no team) with their own rules files, for the tests of team and agent rules
// (ADR 0147, 0148). Call it in a `describe`: it registers its own hooks.
import {
  mkdirSync,
  mkdtempSync,
  rmSync,
  unlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, vi } from "vitest";
import { FsAgent as Agent } from "../src/adapters/definitions/agents.ts";
import type { Action } from "../src/core/domain/types.ts";
import type { GateInput } from "../src/ports/gate.ts";
import { engine, prolog } from "./prolog.ts";
import { tracedGate, traceOf } from "./trace-gate.ts";

const AGENT =
  '---\nrunner: claude-cli\nworkspace: repo\nbash: [git]\ncan_message: [scout]\naccepts_tasks_from: ["*"]\n---\nWork.\n';

const TEAM =
  "---\nname: T\ndescription: A team. Use to test.\nlead: lead\nmembers: [builder]\n---\nCharter.\n";

export function ruleFixture() {
  const fx = { root: "", agentsDir: "", teamsDir: "", granted: false };

  beforeEach(() => {
    fx.root = mkdtempSync(join(tmpdir(), "rule-fixture-"));
    fx.agentsDir = join(fx.root, "agents");
    fx.teamsDir = join(fx.root, "teams");
    for (const id of ["lead", "builder", "other"]) {
      write(fx.agentsDir, id, "agent.md", AGENT);
    }
    write(fx.teamsDir, "t", "team.md", TEAM);
    fx.granted = false;
    vi.spyOn(process.stderr, "write").mockImplementation(() => true);
  });

  afterEach(() => {
    vi.restoreAllMocks();
    // The engine outlives the fixture: empty the files this test wrote.
    const empty = ["own.pl", "more.pl", "bad.pl"].map((name) => ({
      name,
      text: "",
    }));
    for (const id of ["t"]) engine.consultTeam(id, empty);
    for (const id of ["lead", "builder", "other"]) {
      engine.consultAgent(id, empty);
    }
    rmSync(fx.root, { recursive: true, force: true });
  });

  return {
    teamRules: (text: string, file = "own.pl") =>
      write(fx.teamsDir, "t", join("rules", file), text),
    agentRules: (agent: string, text: string, file = "own.pl") =>
      write(fx.agentsDir, agent, join("rules", file), text),
    /** Replace an agent's `agent.md`. */
    agentFile: (agent: string, text: string) =>
      write(fx.agentsDir, agent, "agent.md", text),
    removeTeamRules: (file: string) =>
      unlinkSync(join(fx.teamsDir, "t", "rules", file)),
    /** Whether the next decisions have an approved grant. */
    grant: (on = true) => {
      fx.granted = on;
    },
    /** `"<decision> <rule>"` for `agent` doing `action`; `over` adds input. */
    decide: async (
      agent: string,
      action: Action,
      over: Partial<GateInput> = {},
    ) => {
      const { gate } = prolog(fx.agentsDir, {
        teamsDir: fx.teamsDir,
        granted: () => fx.granted,
      });
      const r = await gate({
        agent,
        action,
        spec: new Agent({ dir: join(fx.agentsDir, agent) }).load(),
        workdir: join(fx.root, "work"),
        ...over,
      });
      return `${r.decision} ${r.rule}`;
    },
    /** The same decision over `rulesDir`, traced: the result and its trace. */
    traced: async (
      agent: string,
      action: Action,
      over: Partial<GateInput> = {},
      opts: { rulesDir?: string; cap?: number } = {},
    ) => {
      const { gate } = tracedGate(fx.agentsDir, {
        teamsDir: fx.teamsDir,
        granted: () => fx.granted,
        ...opts,
      });
      const result = await gate({
        agent,
        action,
        spec: new Agent({ dir: join(fx.agentsDir, agent) }).load(),
        workdir: join(fx.root, "work"),
        ...over,
      });
      return { result, trace: traceOf(result) };
    },
  };
}

function write(base: string, id: string, file: string, text: string) {
  const path = join(base, id, file);
  mkdirSync(join(path, ".."), { recursive: true });
  writeFileSync(path, text);
}

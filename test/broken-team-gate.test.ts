// A team.md that does not load fails closed for every agent it names as lead or
// member; when the names cannot be known, for every agent in no loaded team.
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterAll, describe, expect, it, vi } from "vitest";
import { fsDefinitions } from "../src/adapters/definitions/definitions.ts";
import type { Action } from "../src/core/domain/types.ts";
import { prolog } from "./prolog.ts";
import { ruleFixture } from "./rule-fixture.ts";

const fx = ruleFixture();

const edit: Action = {
  kind: "tool",
  tool: "Edit",
  input: { file_path: "a.ts" },
};
const FROZEN = "restrict(tool(_, edit(_, _)), deny, frozen).\n";
const ALLOW = "allow edit_in_workspace/2";
const BROKEN = "deny rules_error/0";

const teamMd = (lines: string, close = "---\n") =>
  `---\nname: T\ndescription: A team. Use to test.\n${lines}\n${close}Charter.\n`;
const GOOD = teamMd("lead: lead\nmembers: [builder]");

function put(file: string, text: string): void {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, text);
}

describe("a core team.md that does not load", () => {
  it.each([
    ["an unknown member", teamMd("lead: lead\nmembers: [builder, ghost]")],
    ["a YAML typo", teamMd("lead: lead\nmembers: [builder")],
    ["a mistyped key", teamMd("lead: lead\nmemebrs: [builder]")],
  ])(
    "with %s is rules_error for its lead and members until fixed",
    async (_name, text) => {
      fx.teamRules(FROZEN);
      fx.teamFile("t", text);
      expect(await fx.decide("lead", edit)).toBe(BROKEN);
      expect(await fx.decide("builder", edit)).toBe(BROKEN);
      expect(await fx.decide("other", edit)).toBe(ALLOW);
      fx.teamFile("t", GOOD);
      expect(await fx.decide("lead", edit)).toBe("deny team:t:frozen");
      expect(await fx.decide("builder", edit)).toBe("deny team:t:frozen");
    },
  );

  it("does not lock an agent that only its description mentions", async () => {
    fx.teamFile(
      "t",
      "---\nname: T\ndescription: Ask other: a friend.\nlead: lead\nmembers: [builder]\n---\nCharter.\n",
    );
    expect(await fx.decide("builder", edit)).toBe(BROKEN);
    expect(await fx.decide("other", edit)).toBe(ALLOW);
  });

  it.each([
    ["a member", "u", "lead: other\nmembers: [builder]", "builder"],
    ["the lead", "u", "lead: lead\nmembers: [other]", "lead"],
    ["a team read first", "a", "lead: other\nmembers: [builder, x]", "builder"],
  ])(
    "never holds an agent a loaded team already has: %s",
    async (_name, id, lines, held) => {
      fx.teamFile(id, teamMd(lines));
      expect(await fx.decide(held, edit)).toMatch(/^allow /);
      expect(await fx.decide("other", edit)).toMatch(/^deny /);
    },
  );

  it("with names that cannot be known is rules_error for every agent in no loaded team", async () => {
    fx.agentFile(
      "loner",
      "---\nrunner: claude-cli\nworkspace: repo\nbash: [git]\n---\nWork.\n",
    );
    fx.teamFile("u", teamMd("lead: other\nmembers: []"));
    expect(await fx.decide("loner", edit)).toBe(ALLOW);
    fx.teamFile("t", "");
    expect(await fx.decide("lead", edit)).toBe(BROKEN);
    expect(await fx.decide("builder", edit)).toBe(BROKEN);
    expect(await fx.decide("loner", edit)).toBe(BROKEN);
    expect(await fx.decide("other", edit)).toBe(ALLOW);
  });

  it("with frontmatter never closed is rules_error for those it names and every agent in no loaded team", async () => {
    fx.agentFile(
      "loner",
      "---\nrunner: claude-cli\nworkspace: repo\nbash: [git]\n---\nWork.\n",
    );
    fx.teamFile("u", teamMd("lead: other\nmembers: []"));
    // Cut off after the lead: the members cannot be known.
    fx.teamFile(
      "t",
      "---\nname: T\ndescription: A team. Use to test.\nlead: lead\n",
    );
    expect(await fx.decide("lead", edit)).toBe(BROKEN);
    expect(await fx.decide("builder", edit)).toBe(BROKEN);
    expect(await fx.decide("loner", edit)).toBe(BROKEN);
    expect(await fx.decide("other", edit)).toBe(ALLOW);
  });
});

describe("a plugin team.md that does not load", () => {
  const tmp = mkdtempSync(join(tmpdir(), "broken-team-gate-"));
  afterAll(() => rmSync(tmp, { recursive: true, force: true }));

  const agentMd =
    "---\nname: X\ndescription: d\nrunner: claude-sdk\nmodel: sonnet\nworkspace: .\ncan_message: []\nbash: [git]\n---\nBody.\n";

  it("is rules_error for the plugin agents it names, not for others or core agents", async () => {
    vi.spyOn(process.stderr, "write").mockImplementation(() => true);
    const repoDir = join(tmp, "teamless");
    cpSync(join(import.meta.dirname, "fixtures", "plugins", "audio"), repoDir, {
      recursive: true,
    });
    const defs = join(repoDir, ".agentbus");
    put(
      join(defs, "plugin.md"),
      "---\nid: teamless\nname: teamless\nversion: 0.1.0\nworkspaces: [.]\n---\nAgents.\n",
    );
    for (const id of ["mixer", "reviewer", "extra"]) {
      put(join(defs, "agents", id, "agent.md"), agentMd);
    }
    put(
      join(defs, "teams", "dev", "team.md"),
      teamMd("lead: mixer\nmembers: [reviewer, base, ghost]"),
    );
    const core = join(tmp, "core", "agents");
    put(join(core, "base", "agent.md"), agentMd);
    const serverRoot = join(import.meta.dirname, "..");
    const roots = [{ definitionsDir: defs, repoDir, serverRoot }];
    const { gate } = prolog(core, { plugins: roots });

    const decide = async (agent: string) => {
      const spec = fsDefinitions(core, roots).spec(agent);
      if (!spec?.workspace) throw new Error(`no agent ${agent}`);
      const r = await gate({
        agent,
        spec,
        action: {
          kind: "tool",
          tool: "Edit",
          input: { file_path: join(spec.workspace, "a.ts") },
        },
        workdir: spec.workspace,
      });
      return `${r.decision} ${r.rule}`;
    };

    expect(await decide("teamless.mixer")).toBe(BROKEN);
    expect(await decide("teamless.reviewer")).toBe(BROKEN);
    expect(await decide("teamless.extra")).toBe(ALLOW);
    expect(await decide("base")).toBe(ALLOW);
  });
});

// The gate over the `rules:` of plugin.md, team.md and agent.md (ADR 0154,
// decision 7, epic E4): what is consulted into each agent's and team's module,
// and what it decides. One engine per file, and modules outlive a test, so each
// plugin has an id of its own.
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterAll, afterEach, describe, expect, it, vi } from "vitest";
import { fsDefinitions } from "../src/adapters/definitions/definitions.ts";
import type { PluginRoot } from "../src/core/domain/plugin-root.ts";
import type { Action } from "../src/core/domain/types.ts";
import { engine, prolog } from "./prolog.ts";

const repo = join(import.meta.dirname, "..");
const FIXTURE = join(import.meta.dirname, "fixtures", "plugins", "audio");

const tmp = mkdtempSync(join(tmpdir(), "rule-assignments-gate-"));
afterAll(() => rmSync(tmp, { recursive: true, force: true }));
afterEach(() => vi.restoreAllMocks());

function put(file: string, text: string): void {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, text);
}

const rulesYaml = (list?: unknown[]): string =>
  list
    ? `rules:\n${list.map((i) => `  - ${JSON.stringify(i)}`).join("\n")}\n`
    : "";

const agentMd = (canMessage: string, list?: unknown[]) =>
  `---\nname: X\ndescription: d\nrunner: claude-sdk\nmodel: sonnet\nworkspace: .\ncan_message: ${canMessage}\nbash: [git]\n${rulesYaml(list)}---\nBody.\n`;

type Lists = {
  plugin?: unknown[];
  mixer?: unknown[];
  reviewer?: unknown[];
  team?: unknown[];
};

/** A copy of the audio fixture as plugin `id` (the mixer may run git), with `lists` over it. */
function plugin(id: string, lists: Lists = {}): PluginRoot {
  const repoDir = join(tmp, id);
  cpSync(FIXTURE, repoDir, { recursive: true });
  const defs = join(repoDir, ".agentbus");
  put(
    join(defs, "plugin.md"),
    `---\nid: ${id}\nname: ${id}\nversion: 0.1.0\nworkspaces: [.]\n${rulesYaml(lists.plugin)}---\nAgents.\n`,
  );
  put(
    join(defs, "agents", "mixer", "agent.md"),
    agentMd("[reviewer]", lists.mixer),
  );
  put(
    join(defs, "agents", "reviewer", "agent.md"),
    agentMd("[]", lists.reviewer),
  );
  put(
    join(defs, "teams", "dev", "team.md"),
    `---\nname: Dev\ndescription: A team. Use to test.\nlead: mixer\nmembers: [reviewer]\n${rulesYaml(lists.team)}---\nCharter.\n`,
  );
  return { definitionsDir: defs, repoDir, serverRoot: repo };
}

/** A core project with one agent, `base`, that may run git. */
function coreProject(): string {
  const agentsDir = join(tmp, "core", "agents");
  put(join(agentsDir, "base", "agent.md"), agentMd("[]"));
  return agentsDir;
}

const agentsDir = coreProject();

/** `"<decision> <rule>"` of `agent` doing `action`, as the runners hand it to the gate. */
async function decide(
  gate: ReturnType<typeof prolog>["gate"],
  roots: PluginRoot[],
  agent: string,
  action: (workspace: string) => Action,
): Promise<string> {
  const spec = fsDefinitions(agentsDir, roots).spec(agent);
  if (!spec?.workspace) throw new Error(`no agent ${agent} with a workspace`);
  const r = await gate({
    agent,
    spec,
    action: action(spec.workspace),
    workdir: spec.workspace,
  });
  return `${r.decision} ${r.rule}`;
}

const edit =
  (rel: string) =>
  (workspace: string): Action => ({
    kind: "tool",
    tool: "Edit",
    input: { file_path: join(workspace, rel) },
  });
const bash =
  (command: string) =>
  (_workspace: string): Action => ({
    kind: "tool",
    tool: "Bash",
    input: { command },
  });
const send =
  (to: string) =>
  (_workspace: string): Action => ({ kind: "send_message", to, body: "x" });

const OWN_AREA = {
  edit_only: { name: "own_area", paths: ["/src/audio", "/runs"] },
};
const HOSTILE = `/a'])). rule(_, allow, default, x). x(['`;
const hostileList = [
  { no_edit: { name: HOSTILE } },
  { edit_only: { name: "x", paths: [HOSTILE] } },
  { delegate_only: { name: "x", agents: [HOSTILE] } },
  { no_edit: { name: ":- initialization(main)." } },
];

describe("hostile rules: values", () => {
  // `plain` has no `rules:` at all; `valid` only the mixer's edit_only; `hostile`
  // that too, and the hostile values as the whole list of plugin.md, of the
  // reviewer's agent.md and of team.md.
  const plain = plugin("plain");
  const valid = plugin("valid", { mixer: [OWN_AREA] });
  const hostile = plugin("hostile", {
    plugin: hostileList,
    mixer: [OWN_AREA],
    reviewer: hostileList,
    team: hostileList,
  });
  const roots = [plain, valid, hostile];

  it("never reach a module as Prolog, and leave the decisions as the valid rules alone make them", async () => {
    vi.spyOn(process.stderr, "write").mockImplementation(() => true);
    const agents = vi.spyOn(engine, "consultAgent");
    const teams = vi.spyOn(engine, "consultTeam");
    const { gate } = prolog(agentsDir, { plugins: roots });

    const decisions = async (id: string) => ({
      send: await decide(gate, roots, `${id}.mixer`, send(`${id}.reviewer`)),
      editOut: await decide(gate, roots, `${id}.mixer`, edit("src/ui/x.ts")),
      editIn: await decide(gate, roots, `${id}.mixer`, edit("src/audio/x.ts")),
      reviewerEdit: await decide(
        gate,
        roots,
        `${id}.reviewer`,
        edit("src/ui/x.ts"),
      ),
    });
    const strip = (id: string, d: Record<string, string>) =>
      Object.fromEntries(
        Object.entries(d).map(([k, v]) => [k, v.replaceAll(`${id}.`, "")]),
      );
    const got = {
      plain: strip("plain", await decisions("plain")),
      valid: strip("valid", await decisions("valid")),
      hostile: strip("hostile", await decisions("hostile")),
    };

    // Every file handed to any module, whatever the plugin.
    const consulted = [...agents.mock.calls, ...teams.mock.calls].map(
      ([id, files]) => ({ id, files }),
    );
    expect(consulted.length).toBeGreaterThan(0);
    for (const { id, files } of consulted) {
      for (const f of files) {
        expect(f.text, `${id} ${f.name}`).not.toMatch(
          /rule\(|:-|initialization|x\(\[|a'\]/,
        );
      }
    }
    // The valid entry of the hostile plugin did reach the mixer's module.
    const mixerFiles = consulted
      .filter((c) => c.id === "hostile.mixer")
      .flatMap((c) => c.files);
    expect(mixerFiles.map((f) => f.text).join("\n")).toContain(
      "uses(edit_only(own_area, ['/src/audio', '/runs'])).",
    );

    // Without rules: the fixture's can_message, edits in the workspace.
    expect(got.plain.send).toBe("allow can_message/2");
    expect(got.plain.editOut).toBe(got.plain.editIn);
    // The valid plugin decides by its valid entry alone.
    expect(got.valid.send).toBe(got.plain.send);
    expect(got.valid.reviewerEdit).toBe(got.plain.reviewerEdit);
    expect(got.valid.editOut).toBe("deny mixer:own_area");
    expect(got.valid.editIn).toBe(got.plain.editIn);
    // The hostile values are load errors: every action of that plugin is a
    // rules_error, whatever its valid entries say; the others are unchanged.
    expect(got.hostile).toEqual({
      send: "deny rules_error/0",
      editOut: "deny rules_error/0",
      editIn: "deny rules_error/0",
      reviewerEdit: "deny rules_error/0",
    });
  });
});

describe("valid rules: assignments", () => {
  const audio = plugin("audio", {
    plugin: [{ no_verify_skip: { strength: "firm" } }],
    mixer: [OWN_AREA],
  });
  const roots = [audio];
  const { gate } = prolog(agentsDir, { plugins: roots });

  it("are consulted and decide: edit_only denies an edit outside its paths, named after the agent", async () => {
    expect(await decide(gate, roots, "audio.mixer", edit("src/ui/x.ts"))).toBe(
      "deny audio.mixer:own_area",
    );
    expect(
      await decide(gate, roots, "audio.mixer", edit("src/audio/eq.ts")),
    ).toBe("allow edit_in_workspace/2");
    // The reviewer has no edit_only.
    expect(
      await decide(gate, roots, "audio.reviewer", edit("src/ui/x.ts")),
    ).toBe("allow edit_in_workspace/2");
  });

  it("from plugin.md reach every agent of the plugin: no_verify_skip denies --no-verify for both", async () => {
    for (const id of ["audio.mixer", "audio.reviewer"]) {
      expect(
        await decide(gate, roots, id, bash("git commit --no-verify -m x")),
      ).toBe(`deny ${id}:no_verify_skip`);
      expect(await decide(gate, roots, id, bash("git commit -m x"))).toBe(
        "allow bash_allowed/2",
      );
    }
  });

  it("leave core agents alone", async () => {
    expect(
      await decide(gate, roots, "base", bash("git commit --no-verify -m x")),
    ).toBe("allow bash_allowed/2");
    expect(await decide(gate, roots, "base", edit("src/ui/x.ts"))).toBe(
      "allow edit_in_workspace/2",
    );
  });
});

describe("edit_except: an agent edits anywhere but under the listed paths", () => {
  const keep = plugin("keepout", {
    mixer: [{ edit_except: { name: "keep_out", paths: ["/src/ui", "/docs"] } }],
  });
  const roots = [keep];
  const { gate } = prolog(agentsDir, { plugins: roots });

  it("denies an edit under a listed path, named after the agent, at any depth", async () => {
    for (const rel of ["src/ui/x.ts", "src/ui/deep/er/x.ts", "docs/a.md"]) {
      expect(await decide(gate, roots, "keepout.mixer", edit(rel))).toBe(
        "deny keepout.mixer:keep_out",
      );
    }
  });

  it("allows an edit elsewhere in the workspace, root files and sibling folders included", async () => {
    for (const rel of ["package.json", "src/audio/eq.ts", "src/uix/y.ts"]) {
      expect(await decide(gate, roots, "keepout.mixer", edit(rel))).toBe(
        "allow edit_in_workspace/2",
      );
    }
  });

  it("leaves an agent without the rule alone", async () => {
    expect(
      await decide(gate, roots, "keepout.reviewer", edit("src/ui/x.ts")),
    ).toBe("allow edit_in_workspace/2");
  });

  it("refuses a path without a leading slash as a load error", async () => {
    const bad = plugin("keepbad", {
      mixer: [{ edit_except: { name: "keep_out", paths: ["src/ui"] } }],
    });
    const { gate: g } = prolog(agentsDir, { plugins: [bad] });
    vi.spyOn(process.stderr, "write").mockImplementation(() => true);
    expect(
      await decide(g, [bad], "keepbad.mixer", edit("src/audio/x.ts")),
    ).toBe("deny rules_error/0");
  });
});

describe("a commit message with a trailer, against bash_simple", () => {
  const audio = plugin("committer");
  const roots = [audio];
  const { gate } = prolog(agentsDir, { plugins: roots });

  it("passes in the one-line form without angle brackets", async () => {
    const cmd =
      'git commit -m "Add the plugin" -m "Co-Authored-By: Claude Opus 5.5 noreply@anthropic.com"';
    expect(await decide(gate, roots, "committer.mixer", bash(cmd))).toBe(
      "allow bash_allowed/2",
    );
  });

  it("is denied when the trailer has angle brackets", async () => {
    const cmd =
      'git commit -m "Add the plugin" -m "Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>"';
    expect(await decide(gate, roots, "committer.mixer", bash(cmd))).toBe(
      "deny bash_simple/1",
    );
  });
});

describe("load errors of rules: deny the plugin's agents", () => {
  // Every action of an agent of a plugin whose `rules:` do not load.
  const everything = async (
    gate: ReturnType<typeof prolog>["gate"],
    roots: PluginRoot[],
    agent: string,
  ) => {
    const other = agent.endsWith(".mixer") ? "reviewer" : "mixer";
    const mine = send(`${agent.split(".")[0]}.${other}`);
    return Promise.all(
      [mine, edit("src/audio/eq.ts"), bash("git status")].map((make) =>
        decide(gate, roots, agent, make),
      ),
    );
  };

  const cases: [string, Lists, RegExp][] = [
    [
      "an unknown rule in agent.md",
      { mixer: ["no_such_rule"] },
      /agents\/mixer\/agent\.md.*rules\[0\]/,
    ],
    [
      "a bad parameter in agent.md",
      { mixer: [{ edit_only: { name: "own_area", paths: "/src/audio" } }] },
      /agents\/mixer\/agent\.md.*rules\[0\]\.edit_only\.paths/,
    ],
    [
      "a bad edit_except parameter in agent.md",
      { mixer: [{ edit_except: { name: "keep_out", paths: "/docs" } }] },
      /agents\/mixer\/agent\.md.*rules\[0\]\.edit_except\.paths/,
    ],
    [
      "an unknown rule in plugin.md",
      { plugin: [{ no_such_rule: {} }] },
      /plugin\.md.*rules\[0\]/,
    ],
    [
      "a bad parameter in team.md",
      { team: [{ delegate_only: { name: "x", agents: "mixer" } }] },
      /teams\/dev\/team\.md.*rules\[0\]\.delegate_only\.agents/,
    ],
  ];

  it.each(cases)(
    "%s: every action of the plugin's agents is rules_error/0, core and another plugin decide as before",
    async (_name, lists, message) => {
      const broken = plugin("broken", lists);
      const fine = plugin("fine", { mixer: [OWN_AREA] });
      const roots = [broken, fine];
      const written = vi
        .spyOn(process.stderr, "write")
        .mockImplementation(() => true);
      const { gate } = prolog(agentsDir, { plugins: roots });

      for (const agent of ["broken.mixer", "broken.reviewer"]) {
        for (const got of await everything(gate, roots, agent)) {
          expect(got, agent).toBe("deny rules_error/0");
        }
      }
      // The load error names file and field, once.
      const printed = written.mock.calls.map(([t]) => String(t));
      expect(printed.filter((t) => message.test(t))).toHaveLength(1);

      // The other plugin and core decide exactly as without the broken one.
      expect(await decide(gate, roots, "fine.mixer", edit("src/ui/x.ts"))).toBe(
        "deny fine.mixer:own_area",
      );
      expect(
        await decide(gate, roots, "fine.mixer", edit("src/audio/eq.ts")),
      ).toBe("allow edit_in_workspace/2");
      expect(
        await decide(gate, roots, "fine.reviewer", send("fine.mixer")),
      ).toBe("deny can_message/2");
      expect(await decide(gate, roots, "base", bash("git status"))).toBe(
        "allow bash_allowed/2",
      );
    },
  );

  it("is lifted when the file is fixed: the next decision is not a rules_error", async () => {
    const broken = plugin("fixable", { mixer: ["no_such_rule"] });
    const roots = [broken];
    vi.spyOn(process.stderr, "write").mockImplementation(() => true);
    const { gate } = prolog(agentsDir, { plugins: roots });
    expect(
      await decide(gate, roots, "fixable.mixer", edit("src/audio/eq.ts")),
    ).toBe("deny rules_error/0");
    put(
      join(broken.definitionsDir, "agents", "mixer", "agent.md"),
      agentMd("[reviewer]", [OWN_AREA]),
    );
    expect(
      await decide(gate, roots, "fixable.mixer", edit("src/audio/eq.ts")),
    ).toBe("allow edit_in_workspace/2");
    expect(
      await decide(gate, roots, "fixable.mixer", edit("src/ui/x.ts")),
    ).toBe("deny fixable.mixer:own_area");
  });
});

describe("a rules: that is not a list fails closed", () => {
  it.each([
    ["a bare string", "rules: no_verify_skip\n"],
    ["a mapping", "rules: {edit_only: {paths: [/src]}}\n"],
  ])(
    "in a plugin's team.md (%s): the plugin's agents are rules_error, core is not",
    async (_label, yaml) => {
      const broken = plugin("nolist");
      put(
        join(broken.definitionsDir, "teams", "dev", "team.md"),
        `---\nname: Dev\ndescription: A team. Use to test.\nlead: mixer\nmembers: [reviewer]\n${yaml}---\nCharter.\n`,
      );
      const roots = [broken];
      const written = vi
        .spyOn(process.stderr, "write")
        .mockImplementation(() => true);
      const { gate } = prolog(agentsDir, { plugins: roots });
      for (const agent of ["nolist.mixer", "nolist.reviewer"]) {
        expect(await decide(gate, roots, agent, edit("src/audio/eq.ts"))).toBe(
          "deny rules_error/0",
        );
      }
      const printed = written.mock.calls.map(([t]) => String(t));
      expect(
        printed.filter((t) => /teams\/dev\/team\.md.*rules/.test(t)),
      ).toHaveLength(1);
      expect(await decide(gate, roots, "base", bash("git status"))).toBe(
        "allow bash_allowed/2",
      );
    },
  );

  /** A core project: `bad` has the given `rules:`, `good` has none. */
  function coreWith(name: string, list: unknown[]): string {
    const dir = join(tmp, name, "agents");
    put(join(dir, "bad", "agent.md"), agentMd("[]", list));
    put(join(dir, "good", "agent.md"), agentMd("[]"));
    return dir;
  }

  const coreCases: [string, unknown[]][] = [
    ["edit_only with no name", [{ edit_only: { paths: ["src/ui"] } }]],
    ["edit_except with no name", [{ edit_except: { paths: ["src/ui"] } }]],
    ["an unknown rule name", ["no_such_rule"]],
  ];

  it.each(coreCases)(
    "in a core agent.md (%s): that agent is rules_error, another core agent is not",
    async (label, list) => {
      const dir = coreWith(`core-${label.replaceAll(" ", "-")}`, list);
      const written = vi
        .spyOn(process.stderr, "write")
        .mockImplementation(() => true);
      const { gate } = prolog(dir, { plugins: [] });
      const run = async (agent: string) => {
        const spec = fsDefinitions(dir, []).spec(agent);
        if (!spec?.workspace) throw new Error(`no agent ${agent}`);
        const r = await gate({
          agent,
          spec,
          action: bash("git status")(spec.workspace),
          workdir: spec.workspace,
        });
        return `${r.decision} ${r.rule}`;
      };
      expect(await run("bad")).toBe("deny rules_error/0");
      expect(await run("good")).toBe("allow bash_allowed/2");
      const printed = written.mock.calls.map(([t]) => String(t));
      expect(
        printed.filter((t) =>
          /agents\/bad\/rules: .*agents\/bad\/agent\.md/.test(t),
        ),
      ).toHaveLength(1);
    },
  );
});

describe("team rules: assignments", () => {
  it("reach the team's module: consultTeam gets a uses( line for the plugin's team", async () => {
    const roots = [plugin("teamed", { team: ["no_delegation"] })];
    const teams = vi.spyOn(engine, "consultTeam");
    const { gate } = prolog(agentsDir, { plugins: roots });
    await decide(gate, roots, "teamed.mixer", send("teamed.reviewer"));

    const files = teams.mock.calls
      .filter(([id]) => id === "teamed.dev")
      .flatMap(([, f]) => f);
    expect(files.map((f) => f.text).join("\n")).toMatch(
      /^uses\(no_delegation\)\.$/m,
    );
  });
});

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
    // The hostile plugin decides as the plugin with the valid entry only.
    expect(got.hostile).toEqual(got.valid);
    expect(got.hostile.send).toBe(got.plain.send);
    expect(got.hostile.reviewerEdit).toBe(got.plain.reviewerEdit);
    expect(got.hostile.editOut).toBe("deny mixer:own_area");
    expect(got.hostile.editIn).toBe(got.plain.editIn);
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

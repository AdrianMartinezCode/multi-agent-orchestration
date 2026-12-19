// The `rules:` of plugin.md, team.md and agent.md, read and turned into the
// uses/1,2 file each agent and team module is consulted with (ADR 0154,
// decision 7, epic E4). The parsing and the clause text are in
// rule-assignments.test.ts; here is what the loader reads from where, and what
// it does with a bad or hostile list. No engine.
import {
  cpSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import {
  ASSIGNED_FILE,
  type AssignedRules,
  loadRuleAssignments,
  type RuleAssignments,
  readCatalogue,
} from "../src/adapters/definitions/rule-assignments.ts";
import type { PluginRoot } from "../src/core/domain/plugin-root.ts";
import type { Catalogue } from "../src/core/domain/rule-assignments.ts";
import { RULES_DIR } from "./prolog.ts";

const repo = join(import.meta.dirname, "..");
const FIXTURE = join(import.meta.dirname, "fixtures", "plugins", "audio");
const CATALOGUE_FILE = join(RULES_DIR, "lib", "catalogue.json");
const catalogue: Catalogue = JSON.parse(readFileSync(CATALOGUE_FILE, "utf8"));

const tmp = mkdtempSync(join(tmpdir(), "rule-assignments-load-"));
afterAll(() => rmSync(tmp, { recursive: true, force: true }));

let n = 0;
function put(file: string, text: string): void {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, text);
}

/** The `rules:` key of a frontmatter, one JSON (so YAML flow) item per line. */
const rulesYaml = (list?: unknown[]): string => {
  if (!list) return "";
  if (list.length === 0) return "rules: []\n";
  return `rules:\n${list.map((i) => `  - ${JSON.stringify(i)}`).join("\n")}\n`;
};

const agentMd = (list?: unknown[], canMessage = "[]") =>
  `---\nname: X\ndescription: d\nrunner: claude-sdk\nmodel: sonnet\nworkspace: .\ncan_message: ${canMessage}\n${rulesYaml(list)}---\nBody.\n`;

const teamMd = (lead: string, members: string, list?: unknown[]) =>
  `---\nname: Dev\ndescription: A team. Use to test.\nlead: ${lead}\nmembers: ${members}\n${rulesYaml(list)}---\nCharter.\n`;

/** The `rules:` list of each file of a plugin; none leaves the key out. */
type Lists = {
  plugin?: unknown[];
  mixer?: unknown[];
  reviewer?: unknown[];
  team?: unknown[];
};

/** A copy of the audio fixture as plugin `id`, with `lists` written over it. */
function plugin(id: string, lists: Lists = {}): PluginRoot {
  const repoDir = join(tmp, `${id}-${n++}`);
  cpSync(FIXTURE, repoDir, { recursive: true });
  const defs = join(repoDir, ".agentbus");
  put(
    join(defs, "plugin.md"),
    `---\nid: ${id}\nname: ${id}\nversion: 0.1.0\nworkspaces: [.]\n${rulesYaml(lists.plugin)}---\nAgents.\n`,
  );
  put(
    join(defs, "agents", "mixer", "agent.md"),
    agentMd(lists.mixer, "[reviewer]"),
  );
  put(join(defs, "agents", "reviewer", "agent.md"), agentMd(lists.reviewer));
  put(
    join(defs, "teams", "dev", "team.md"),
    teamMd("mixer", "[reviewer]", lists.team),
  );
  return { definitionsDir: defs, repoDir, serverRoot: repo };
}

/** A core project with agents `base` and `aide` and a team `ct`; returns its agents dir. */
function core(lists: { base?: unknown[]; team?: unknown[] } = {}): string {
  const agentsDir = join(tmp, `core-${n++}`, "agents");
  put(join(agentsDir, "base", "agent.md"), agentMd(lists.base));
  put(join(agentsDir, "aide", "agent.md"), agentMd());
  put(
    join(agentsDir, "..", "teams", "ct", "team.md"),
    teamMd("base", "[aide]", lists.team),
  );
  return agentsDir;
}

const load = (agentsDir: string, roots: PluginRoot[], teamsDir?: string) =>
  loadRuleAssignments(agentsDir, roots, catalogue, teamsDir);

const find = (r: RuleAssignments, kind: "agent" | "team", id: string) =>
  r.rules.find((a) => a.kind === kind && a.id === id);

const keys = (r: RuleAssignments) =>
  r.rules.map((a) => `${a.kind}:${a.id}`).sort();

/** The uses(...) lines of a generated file, in order. */
const lines = (a: AssignedRules | undefined): string[] =>
  (a?.file.text ?? "").split("\n").filter((l) => l.startsWith("uses("));

const errorsOf = (r: RuleAssignments, id: string) => r.errors.get(id) ?? [];

const FIRM = { no_verify_skip: { strength: "firm" } };
const FIRM_LINE = "uses(no_verify_skip, firm).";
const READ_ONLY = { no_edit: { name: "read_only" } };
const READ_ONLY_LINE = "uses(no_edit(read_only)).";
const OWN_AREA = {
  edit_only: { name: "own_area", paths: ["/src/audio", "/runs"] },
};
const OWN_AREA_LINE = "uses(edit_only(own_area, ['/src/audio', '/runs'])).";

const HOSTILE = `/a'])). rule(_, allow, default, x). x(['`;

describe("loadRuleAssignments: where the rules go", () => {
  it("gives the plugin.md rules to every agent of the plugin", () => {
    const r = load(core(), [plugin("audio", { plugin: [FIRM] })]);
    for (const id of ["audio.mixer", "audio.reviewer"]) {
      const got = find(r, "agent", id);
      expect(got, id).toEqual({
        kind: "agent",
        id,
        plugin: "audio",
        file: { name: ASSIGNED_FILE, text: expect.any(String) },
        sources: expect.any(Array),
      });
      expect(lines(got)).toEqual([FIRM_LINE]);
    }
    expect(keys(r)).toEqual(["agent:audio.mixer", "agent:audio.reviewer"]);
    expect([...r.errors.values()].flat()).toEqual([]);
  });

  it("gives an agent.md's rules to that agent only, after the plugin-wide ones, in one file", () => {
    const r = load(core(), [
      plugin("audio", { plugin: [FIRM], mixer: [OWN_AREA, READ_ONLY] }),
    ]);
    const mixer = find(r, "agent", "audio.mixer");
    expect(lines(mixer)).toEqual([FIRM_LINE, OWN_AREA_LINE, READ_ONLY_LINE]);
    expect(r.rules.filter((a) => a.id === "audio.mixer")).toHaveLength(1);
    expect(lines(find(r, "agent", "audio.reviewer"))).toEqual([FIRM_LINE]);
  });

  it("gives a plugin team.md's rules to the team, and to no agent", () => {
    const r = load(core(), [plugin("audio", { team: [OWN_AREA] })]);
    const team = find(r, "team", "audio.dev");
    expect(team).toEqual({
      kind: "team",
      id: "audio.dev",
      plugin: "audio",
      file: { name: ASSIGNED_FILE, text: expect.any(String) },
      sources: expect.any(Array),
    });
    expect(lines(team)).toEqual([OWN_AREA_LINE]);
    expect(keys(r)).toEqual(["team:audio.dev"]);
    expect([...r.errors.values()].flat()).toEqual([]);
  });

  it("gives a core agent its rules with no plugin, and a core team its own", () => {
    const r = load(core({ base: ["no_delegation"], team: ["no_heldout"] }), [
      plugin("audio"),
    ]);
    const base = find(r, "agent", "base");
    expect(base).toBeDefined();
    expect(base?.file.name).toBe(ASSIGNED_FILE);
    expect("plugin" in (base as AssignedRules)).toBe(false);
    expect(lines(base)).toEqual(["uses(no_delegation)."]);
    const team = find(r, "team", "ct");
    expect(team).toBeDefined();
    expect("plugin" in (team as AssignedRules)).toBe(false);
    expect(lines(team)).toEqual(["uses(no_heldout)."]);
    expect(keys(r)).toEqual(["agent:base", "team:ct"]);
    expect([...r.errors.values()].flat()).toEqual([]);
  });

  it("reads a core team from the teams folder it is given", () => {
    const agentsDir = core();
    const teamsDir = join(tmp, `teams-${n++}`);
    put(
      join(teamsDir, "elsewhere", "team.md"),
      teamMd("base", "[aide]", ["no_delegation"]),
    );
    const r = load(agentsDir, [], teamsDir);
    expect(keys(r)).toEqual(["team:elsewhere"]);
  });

  it("records for each clause of the file the real file and line of its entry", () => {
    const root = plugin("audio", {
      plugin: [FIRM],
      mixer: [OWN_AREA, READ_ONLY],
      team: [OWN_AREA],
    });
    const defs = root.definitionsDir;
    const at = (file: string, text: string) => ({
      file,
      line:
        readFileSync(file, "utf8")
          .split("\n")
          .findIndex((l) => l.includes(text)) + 1,
    });
    const pluginMd = join(defs, "plugin.md");
    const mixerMd = join(defs, "agents", "mixer", "agent.md");
    const r = load(core(), [root]);
    expect(find(r, "agent", "audio.mixer")?.sources).toEqual([
      at(pluginMd, "no_verify_skip"),
      at(mixerMd, "edit_only"),
      at(mixerMd, "no_edit"),
    ]);
    expect(find(r, "agent", "audio.reviewer")?.sources).toEqual([
      at(pluginMd, "no_verify_skip"),
    ]);
    expect(find(r, "team", "audio.dev")?.sources).toEqual([
      at(join(defs, "teams", "dev", "team.md"), "edit_only"),
    ]);
    expect(at(mixerMd, "edit_only").line).toBeGreaterThan(1);
  });

  it("gives the line of the rules key to an entry of a flow-style list", () => {
    const root = plugin("audio");
    const mixerMd = join(root.definitionsDir, "agents", "mixer", "agent.md");
    put(
      mixerMd,
      "---\nname: X\ndescription: d\nrunner: claude-sdk\nmodel: sonnet\nworkspace: .\ncan_message: [reviewer]\nrules: [no_delegation, no_heldout]\n---\nBody.\n",
    );
    const mixer = find(load(core(), [root]), "agent", "audio.mixer");
    expect(mixer?.sources).toEqual([
      { file: mixerMd, line: 8 },
      { file: mixerMd, line: 8 },
    ]);
  });

  it("gives nothing, not an empty file, to what has no rules", () => {
    const r = load(core(), [plugin("audio"), plugin("video")]);
    expect(r.rules).toEqual([]);
    expect([...r.errors.values()].flat()).toEqual([]);
    const empty = load(core({ base: [] }), [plugin("audio", { mixer: [] })]);
    expect(empty.rules).toEqual([]);
  });

  it("resolves a short agent name in a plugin like the frontmatter does", () => {
    const delegate = {
      delegate_only: { name: "only_peers", agents: ["reviewer", "researcher"] },
    };
    const r = load(core(), [plugin("audio", { mixer: [delegate] })]);
    expect(lines(find(r, "agent", "audio.mixer"))).toEqual([
      "uses(delegate_only(only_peers, ['audio.reviewer', researcher])).",
    ]);
    expect([...r.errors.values()].flat()).toEqual([]);
  });

  it("reads the files on every call, with no cache", () => {
    const root = plugin("audio", { mixer: [READ_ONLY] });
    const agentsDir = core();
    expect(
      lines(find(load(agentsDir, [root]), "agent", "audio.mixer")),
    ).toEqual([READ_ONLY_LINE]);
    put(
      join(root.definitionsDir, "agents", "mixer", "agent.md"),
      agentMd([OWN_AREA], "[reviewer]"),
    );
    expect(
      lines(find(load(agentsDir, [root]), "agent", "audio.mixer")),
    ).toEqual([OWN_AREA_LINE]);
    put(
      join(root.definitionsDir, "agents", "mixer", "agent.md"),
      agentMd(undefined, "[reviewer]"),
    );
    expect(
      find(load(agentsDir, [root]), "agent", "audio.mixer"),
    ).toBeUndefined();
  });
});

type Where = "plugin" | "agent" | "team";

const FILES: Record<Where, RegExp> = {
  plugin: /plugin\.md$/,
  agent: /agents[/\\]mixer[/\\]agent\.md$/,
  team: /teams[/\\]dev[/\\]team\.md$/,
};

/** The audio plugin with `bad` as the list of `where`, and a good list in each other place. */
function withList(where: Where, bad: unknown[]): PluginRoot {
  const lists: Lists = { mixer: [READ_ONLY], reviewer: ["no_delegation"] };
  lists.team = ["no_heldout"];
  if (where === "plugin") lists.plugin = bad;
  else if (where === "agent") lists.mixer = bad;
  else lists.team = bad;
  return plugin("audio", lists);
}

describe("loadRuleAssignments: errors", () => {
  const MARKER = "search_scope";
  const MARKER_LINE = "uses(search_scope).";
  const bads: [string, unknown, RegExp][] = [
    ["an unknown rule", "no_such_rule", /^rules\[0\]/],
    [
      "an undeclared parameter",
      { no_delegation: { name: "x" } },
      /^rules\[0\]\.no_delegation\.name$/,
    ],
    [
      "a wrong-typed value",
      { edit_only: { name: "own_area", paths: "/runs" } },
      /^rules\[0\]\.edit_only\.paths$/,
    ],
    [
      "a wrong-typed edit_except value",
      { edit_except: { name: "keep_out", paths: "/docs" } },
      /^rules\[0\]\.edit_except\.paths$/,
    ],
    [
      "edit_except with no name",
      { edit_except: { paths: ["/docs"] } },
      /^rules\[0\]\.edit_except\.name$/,
    ],
    [
      "invariant on heldout_ask",
      { heldout_ask: { strength: "invariant" } },
      /^rules\[0\]\.heldout_ask\.strength$/,
    ],
  ];

  for (const where of ["plugin", "agent", "team"] as const) {
    for (const [label, bad, field] of bads) {
      it(`reports ${label} in the ${where} list on its file and field, and drops that list only`, () => {
        const agentsDir = core({ base: ["no_heldout"] });
        const video = plugin("video", { plugin: [FIRM] });
        const r = load(agentsDir, [withList(where, [bad, MARKER]), video]);

        const errors = errorsOf(r, "audio");
        expect(errors).toHaveLength(1);
        expect(errors[0]?.file).toMatch(FILES[where]);
        expect(errors[0]?.field).toMatch(field);

        // The bad list gives nothing, not even its good entry.
        expect(r.rules.some((a) => lines(a).includes(MARKER_LINE))).toBe(false);
        const expected = [
          "agent:base",
          "agent:video.mixer",
          "agent:video.reviewer",
          "agent:audio.reviewer",
          ...(where === "agent" ? [] : ["agent:audio.mixer"]),
          ...(where === "team" ? [] : ["team:audio.dev"]),
        ];
        expect(keys(r)).toEqual(expected.sort());

        // Another plugin and core load as if nothing was wrong.
        expect(errorsOf(r, "video")).toEqual([]);
        expect(errorsOf(r, "core")).toEqual([]);
        expect(lines(find(r, "agent", "video.mixer"))).toEqual([FIRM_LINE]);
        expect(lines(find(r, "agent", "base"))).toEqual(["uses(no_heldout)."]);
      });
    }
  }

  it.each([
    ["agent", /agents[/\\]base[/\\]agent\.md$/],
    ["team", /teams[/\\]ct[/\\]team\.md$/],
  ] as const)(
    "reports a bad core %s list under core, leaving plugins loading",
    (where, file) => {
      const bad = [{ heldout_ask: { strength: "invariant" } }, MARKER];
      const agentsDir = core(where === "agent" ? { base: bad } : { team: bad });
      const r = load(agentsDir, [plugin("audio", { plugin: [FIRM] })]);
      const errors = errorsOf(r, "core");
      expect(errors).toHaveLength(1);
      expect(errors[0]?.file).toMatch(file);
      expect(errors[0]?.field).toBe("rules[0].heldout_ask.strength");
      expect(errorsOf(r, "audio")).toEqual([]);
      expect(keys(r)).toEqual(["agent:audio.mixer", "agent:audio.reviewer"]);
      expect(r.rules.some((a) => lines(a).includes(MARKER_LINE))).toBe(false);
    },
  );
});

describe("loadRuleAssignments: a rules: that is not a list (fail closed)", () => {
  const notLists: [string, string][] = [
    ["a bare string", "rules: no_verify_skip\n"],
    ["a mapping", "rules: {edit_only: {paths: [/src]}}\n"],
  ];

  it.each(notLists)(
    "reports %s in a plugin's team.md under the plugin, on its file and field",
    (_label, yaml) => {
      const audio = plugin("audio");
      put(
        join(audio.definitionsDir, "teams", "dev", "team.md"),
        `---\nname: Dev\ndescription: A team. Use to test.\nlead: mixer\nmembers: [reviewer]\n${yaml}---\nCharter.\n`,
      );
      const r = load(core(), [audio]);
      const errors = errorsOf(r, "audio");
      expect(errors).toHaveLength(1);
      expect(errors[0]?.file).toMatch(/teams[/\\]dev[/\\]team\.md$/);
      expect(errors[0]?.field).toBe("rules");
      expect(errorsOf(r, "core")).toEqual([]);
    },
  );

  it("keeps a plugin team with no rules: or an empty one free of errors", () => {
    const r = load(core(), [plugin("audio", { team: [] }), plugin("video")]);
    expect([...r.errors.values()].flat()).toEqual([]);
    expect(r.failed).toEqual([]);
  });

  it.each(notLists)(
    "reports %s in a core team.md for that team only",
    (_label, yaml) => {
      const agentsDir = core();
      put(
        join(agentsDir, "..", "teams", "ct", "team.md"),
        `---\nname: Dev\ndescription: A team. Use to test.\nlead: base\nmembers: [aide]\n${yaml}---\nCharter.\n`,
      );
      const r = load(agentsDir, []);
      expect(r.failed).toHaveLength(1);
      expect(r.failed[0]).toMatchObject({ kind: "team", id: "ct" });
      expect(r.failed[0]?.errors[0]?.field).toBe("rules");
      expect(r.failed[0]?.errors[0]?.file).toMatch(/team\.md$/);
    },
  );

  it.each([
    ["agent", /agents[/\\]base[/\\]agent\.md$/],
    ["team", /teams[/\\]ct[/\\]team\.md$/],
  ] as const)(
    "names the core %s that has a bad list in `failed`, and no other",
    (where, file) => {
      const bad = [{ edit_only: { paths: ["src/ui"] } }, "no_such_rule"];
      const agentsDir = core(where === "agent" ? { base: bad } : { team: bad });
      const r = load(agentsDir, [plugin("audio", { plugin: [FIRM] })]);
      expect(r.failed.map((f) => `${f.kind}:${f.id}`)).toEqual([
        `${where}:${where === "agent" ? "base" : "ct"}`,
      ]);
      const errors = r.failed[0]?.errors ?? [];
      expect(errors.length).toBeGreaterThan(0);
      for (const e of errors) expect(e.file).toMatch(file);
      // The same errors are still under `core`.
      expect(errorsOf(r, "core")).toEqual(errors);
      // A plugin's failure is not a core one.
      const broken = load(core(), [
        plugin("audio", { mixer: ["no_such_rule"] }),
      ]);
      expect(broken.failed).toEqual([]);
    },
  );
});

describe("loadRuleAssignments: hostile values", () => {
  const COLON_DASH = ":- initialization(main).";
  const hostile: [string, unknown][] = [
    ["a name", { no_edit: { name: HOSTILE } }],
    ["a path", { edit_only: { name: "x", paths: [HOSTILE] } }],
    ["an edit_except path", { edit_except: { name: "x", paths: [HOSTILE] } }],
    ["an agent", { delegate_only: { name: "x", agents: [HOSTILE] } }],
    ["a value starting with ':- '", { no_edit: { name: COLON_DASH } }],
  ];

  /** The lines each entity has when only the list of `where` is lost. */
  const expectedLines = (where: Where) => ({
    mixer: [
      ...(where === "plugin" ? [] : [FIRM_LINE]),
      ...(where === "agent" ? [] : [READ_ONLY_LINE]),
    ],
    reviewer: [...(where === "plugin" ? [] : [FIRM_LINE]), "uses(no_heldout)."],
    team: where === "team" ? [] : ["uses(no_delegation)."],
  });

  for (const where of ["plugin", "agent", "team"] as const) {
    for (const [label, entry] of hostile) {
      it(`refuses ${label} in ${where === "agent" ? "agent.md" : `${where}.md`} as an error, never as Prolog, and keeps the other lists`, () => {
        const lists: Lists = {
          plugin: [FIRM],
          mixer: [READ_ONLY],
          reviewer: ["no_heldout"],
          team: ["no_delegation"],
        };
        // The hostile entry is the whole list of its file.
        if (where === "agent") lists.mixer = [entry];
        else lists[where] = [entry];
        const r = load(core(), [plugin("audio", lists)]);

        const errors = errorsOf(r, "audio");
        expect(errors.length).toBeGreaterThanOrEqual(1);
        expect(errors[0]?.file).toMatch(FILES[where]);
        for (const a of r.rules) {
          expect(a.file.text, `${a.kind}:${a.id}`).not.toMatch(
            /rule\(|:-|initialization|allow/,
          );
        }

        const want = expectedLines(where);
        expect(lines(find(r, "agent", "audio.mixer"))).toEqual(want.mixer);
        expect(lines(find(r, "agent", "audio.reviewer"))).toEqual(
          want.reviewer,
        );
        expect(lines(find(r, "team", "audio.dev"))).toEqual(want.team);
      });
    }
  }
});

describe("readCatalogue", () => {
  it("returns the entries of rules/lib/catalogue.json", () => {
    const got = readCatalogue(RULES_DIR);
    expect(got).toEqual(catalogue);
    expect(got.edit_only?.params.map((p) => p.name)).toEqual(["name", "paths"]);
    expect(got.no_delegation?.params).toEqual([]);
  });

  it("throws while the catalogue is missing or is not JSON", () => {
    const rulesDir = join(tmp, `rules-${n++}`);
    put(join(rulesDir, "lib", "catalogue.json"), JSON.stringify(catalogue));
    expect(readCatalogue(rulesDir)).toEqual(catalogue);

    put(join(rulesDir, "lib", "catalogue.json"), "{ not json");
    expect(() => readCatalogue(rulesDir)).toThrow();

    rmSync(join(rulesDir, "lib", "catalogue.json"));
    expect(() => readCatalogue(rulesDir)).toThrow();
  });
});

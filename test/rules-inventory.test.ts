// rules/inventory.json lists every rule and fact the gate has, by scope, with
// its strength (ADR 0148), so a browser can show them. The test builds the same
// list from the engine and the rule files and compares it, so a rule added,
// renamed or given another strength fails until the inventory is recorded:
// pnpm inventory:record
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";
import {
  loadRuleAssignments,
  readCatalogue,
} from "../src/adapters/out/definitions/rule-assignments.ts";
import { agentFacts } from "../src/adapters/out/swipl/facts.ts";
import { PrologRules } from "../src/adapters/out/swipl/rules.ts";
import { clauseRefOf } from "../src/adapters/out/swipl/trace.ts";
import { teamsDirFor } from "../src/core/agent/domain/model/team.ts";
import type { PluginRoot } from "../src/core/plugin/domain/model/plugin-root.ts";
import { AGENTS, DEFINITIONS } from "./definitions.ts";
import { engine, RULES_DIR } from "./prolog.ts";
import { loadSpecs } from "./support/definitions.ts";

const ROOT = join(import.meta.dirname, "..");
const TEAMS = teamsDirFor(AGENTS);
const FILE = join(RULES_DIR, "inventory.json");
// The fixture plugin's `rules:` (ADR 0154): its assignments are recorded too.
const FIXTURE = join(import.meta.dirname, "fixtures", "plugins", "audio");
const PLUGINS: PluginRoot[] = [
  {
    definitionsDir: join(FIXTURE, ".agentbus"),
    repoDir: FIXTURE,
    serverRoot: ROOT,
  },
];

type Strength = "default" | "firm" | "invariant";
type Entry = {
  name: string;
  kind: "decide" | "restrict" | "lib_rule" | "fact" | "limit" | "assignment";
  scope: string;
  file: string;
  /** assignment: the line of the `rules:` entry in `file`. */
  line?: number;
  /** assignment: the plugin whose files hold it. */
  plugin?: string;
  strength?: Strength;
  decisions?: string[];
  params?: string[];
  adrs: string[];
};

/** A fixture's file is under the repo's root, a rule file of ours is not. */
const read = (file: string) =>
  readFileSync(
    join(file.startsWith("test/") ? ROOT : DEFINITIONS, file),
    "utf8",
  );
const lines = (file: string) => read(file).split("\n");

/** The ADR numbers cited in the comment lines just above `line` (1-based), else in the file's first comment block. */
function adrsFor(file: string, line: number): string[] {
  const text = lines(file);
  const block = (from: number): string => {
    const out: string[] = [];
    for (let i = from; i >= 0 && text[i]?.startsWith("%"); i--) {
      out.unshift(text[i] as string);
    }
    return out.join(" ");
  };
  let comment = block(line - 2);
  if (!/ADRs?\s/.test(comment)) {
    let end = 0;
    while (text[end]?.startsWith("%")) end++;
    comment = block(end - 1);
  }
  const numbers = new Set<string>();
  for (const m of comment.matchAll(/ADRs?\s+((?:\d{4}[,\s]*(?:and\s+)?)+)/g)) {
    for (const n of (m[1] as string).match(/\d{4}/g) ?? []) numbers.add(n);
  }
  return [...numbers].sort();
}

type Rows = (string | number)[][];
const rows = (goal: string, bindings = {}): Rows =>
  ((engine.once(goal, bindings) as { Rows: Rows } | null)?.Rows ?? []) as Rows;

const STRENGTHS = ["default", "firm", "invariant"] as const;

/** `rule_strength/3` rows of core/gate.pl: name, decision, strength. */
function coreStrengths(): Map<string, Strength> {
  const best = new Map<string, Strength>();
  for (const [name, , s] of rows(
    "findall([N, D, S], rule_strength(N, D, S), Rows)",
  )) {
    const old = best.get(name as string);
    const strength = s as Strength;
    if (!old || STRENGTHS.indexOf(strength) > STRENGTHS.indexOf(old)) {
      best.set(name as string, strength);
    }
  }
  return best;
}

function decideEntries(): Entry[] {
  const strengths = coreStrengths();
  const found = new Map<string, Entry>();
  // The feature rules, and the two core ones (human_any/0, default_deny/0).
  const heads = [
    ...rows(
      "findall([F, R, D, File, L], (clause(feature_rule(F, _, _, D0, R), _, Ref), atom(R), (var(D0) -> D = any ; D = D0), clause_property(Ref, file(File)), clause_property(Ref, line_count(L))), Rows)",
    ),
    ...rows(
      "findall([global, R, D, File, L], (clause(decide_rule(_, _, D, R), _, Ref), atom(R), atom(D), clause_property(Ref, file(File)), clause_property(Ref, line_count(L))), Rows)",
    ),
  ];
  for (const [feature, name, decision, path, line] of heads) {
    const file = (path as string).replace(/^\//, "");
    const scope = feature === "global" ? "global" : `feature:${feature}`;
    const key = `${scope} ${name}`;
    const entry = found.get(key) ?? {
      name: name as string,
      kind: "decide" as const,
      scope,
      file,
      strength: strengths.get(name as string) ?? "default",
      decisions: [],
      adrs: adrsFor(file, line as number),
    };
    if (!entry.decisions?.includes(decision as string)) {
      entry.decisions?.push(decision as string);
    }
    found.set(key, entry);
  }
  for (const e of found.values()) e.decisions?.sort();
  return [...found.values()];
}

function libEntries(): Entry[] {
  const out: Entry[] = [];
  for (const name of readdirSync(join(RULES_DIR, "lib")).sort()) {
    const file = `rules/lib/${name}`;
    lines(file).forEach((text, i) => {
      const m = text.match(/^lib_restrict\((\w+)(?:\(([^)]*)\))?,/);
      if (!m) return;
      const params = m[2] ? m[2].split(",").map((p) => p.trim()) : [];
      const id = `${m[1]}/${params.length}`;
      if (out.some((e) => e.name === id)) return;
      out.push({
        name: id,
        kind: "lib_rule",
        scope: "global",
        file,
        strength: "default",
        params,
        adrs: adrsFor(file, i + 1),
      });
    });
  }
  return out;
}

/** The restrict/3 names and uses declarations of each agent's and team's rules. */
function moduleEntries(): Entry[] {
  const out: Entry[] = [];
  const sources = [
    ["agent", AGENTS],
    ["team", TEAMS],
  ] as const;
  for (const [kind, root] of sources) {
    for (const id of readdirSync(root).sort()) {
      if (!existsSync(join(root, id, "rules"))) continue;
      const module = `${kind}:${id}`;
      const scope = module;
      const from = (goal: string) => rows(goal, { M: module });
      const add = (
        name: string,
        path: string,
        line: number,
        strength: Strength = "default",
      ) => {
        const file = path.replace(
          /^\/(agents|teams)\/([^/]+)\//,
          "$1/$2/rules/",
        );
        out.push({
          name,
          kind: "restrict",
          scope,
          file,
          strength,
          adrs: adrsFor(file, line),
        });
      };
      for (const [name, path, line] of from(
        "findall([N, File, L], (clause(M:restrict(_, _, N), _, Ref), atom(N), clause_property(Ref, file(File)), clause_property(Ref, line_count(L))), Rows)",
      )) {
        add(name as string, path as string, line as number);
      }
      for (const [text, path, line] of from(
        "findall([T, File, L], (clause(M:uses(R), true, Ref), format(atom(T), '~q', [R]), clause_property(Ref, file(File)), clause_property(Ref, line_count(L))), Rows)",
      )) {
        add(`uses(${text})`, path as string, line as number);
      }
      // uses(Rule, Strength): the strength is the one the file declares.
      for (const [text, strength, path, line] of from(
        "findall([T, S, File, L], (clause(M:uses(R, S), true, Ref), format(atom(T), '~q', [R]), clause_property(Ref, file(File)), clause_property(Ref, line_count(L))), Rows)",
      )) {
        add(
          `uses(${text})`,
          path as string,
          line as number,
          strength as Strength,
        );
      }
    }
  }
  return out;
}

/**
 * The `uses` clauses the `rules:` of plugin.md, team.md and agent.md generate
 * (ADR 0154), each with the real file and line of its entry (never the generated
 * agentbus-rules.pl) and its plugin; read from the engine like moduleEntries.
 */
function assignmentEntries(rules: PrologRules): Entry[] {
  const out: Entry[] = [];
  const found = loadRuleAssignments(
    AGENTS,
    PLUGINS,
    readCatalogue(RULES_DIR),
    TEAMS,
  );
  for (const a of found.rules) {
    const module = `${a.kind}:${a.id}`;
    const from = (goal: string) => rows(goal, { M: module });
    const add = (
      text: string,
      path: string,
      line: number,
      strength: Strength,
    ) => {
      const ref = clauseRefOf(path, line, "uses", 1);
      if (!ref) throw new Error(`${path} is not a rules file`);
      const source = rules.relocate(ref);
      out.push({
        name: `uses(${text})`,
        kind: "assignment",
        scope: module,
        file: relative(ROOT, source.file),
        line: source.line,
        ...(source.plugin !== undefined && { plugin: source.plugin }),
        strength,
        adrs: [],
      });
    };
    for (const [text, path, line] of from(
      "findall([T, File, L], (clause(M:uses(R), true, Ref), format(atom(T), '~q', [R]), clause_property(Ref, file(File)), clause_property(Ref, line_count(L))), Rows)",
    )) {
      add(text as string, path as string, line as number, "default");
    }
    for (const [text, strength, path, line] of from(
      "findall([T, S, File, L], (clause(M:uses(R, S), true, Ref), format(atom(T), '~q', [R]), clause_property(Ref, file(File)), clause_property(Ref, line_count(L))), Rows)",
    )) {
      add(text as string, path as string, line as number, strength as Strength);
    }
  }
  return out;
}

/** Facts the rules read: the `dynamic` declarations of core/gate.pl. */
function factEntries(): Entry[] {
  const file = "rules/core/gate.pl";
  const out: Entry[] = [];
  lines(file).forEach((text, i) => {
    const m = text.match(/^:- dynamic (.+)\.$/);
    if (!m) return;
    for (const pi of (m[1] as string).split(",")) {
      const name = pi.trim();
      if (name === "feature_rule/5") continue;
      out.push({
        name,
        kind: "fact",
        scope: "global",
        file,
        adrs: adrsFor(file, i + 1),
      });
    }
  });
  return out;
}

function limitEntries(): Entry[] {
  const file = "rules/core/limits.pl";
  const out: Entry[] = [];
  lines(file).forEach((text, i) => {
    const m = text.match(/^(\w+)\((.+)\)\.$/);
    if (!m) return;
    out.push({
      name: `${m[1]}/1`,
      kind: "limit",
      scope: "global",
      file,
      params: [m[2] as string],
      adrs: adrsFor(file, i + 1),
    });
  });
  return out;
}

// The rule files load into the shared engine, for the clauses to inspect.
const prologRules = new PrologRules(engine, RULES_DIR, AGENTS, TEAMS, () =>
  loadRuleAssignments(AGENTS, PLUGINS, readCatalogue(RULES_DIR), TEAMS),
);
prologRules.load();
const live: Entry[] = [
  ...decideEntries(),
  ...libEntries(),
  ...moduleEntries(),
  ...assignmentEntries(prologRules),
  ...factEntries(),
  ...limitEntries(),
];

if (process.env.INVENTORY_RECORD === "1") {
  writeFileSync(FILE, `${JSON.stringify(live, null, 2)}\n`);
}
const saved: Entry[] = JSON.parse(readFileSync(FILE, "utf8"));

describe("rules/inventory.json", () => {
  it("lists the rules and facts the engine and the rule files have, with their strength", () => {
    expect(saved).toEqual(live);
  });

  it("has one entry per scope and name", () => {
    const keys = saved.map((e) => `${e.kind} ${e.scope} ${e.name}`);
    expect(new Set(keys).size).toBe(keys.length);
  });

  it("gives every decide, lib_rule and restrict entry a strength", () => {
    for (const e of saved) {
      if (["decide", "lib_rule", "restrict"].includes(e.kind)) {
        expect(STRENGTHS, e.name).toContain(e.strength);
      }
    }
  });

  it("names a decide entry for every rule_strength/3 name, with its strongest strength", () => {
    const decide = new Map(
      saved.filter((e) => e.kind === "decide").map((e) => [e.name, e]),
    );
    for (const [name, strength] of coreStrengths()) {
      expect(decide.get(name)?.strength, name).toBe(strength);
    }
  });

  it("covers every fact the specs produce", () => {
    const facts = new Set(
      saved.filter((e) => e.kind === "fact").map((e) => e.name),
    );
    const specs = loadSpecs(AGENTS);
    for (const f of agentFacts(specs)) {
      expect(facts.has(`${f.name}/${f.args.length}`), f.name).toBe(true);
    }
  });

  it("cites ADRs that exist", () => {
    const have = new Set(
      readdirSync(join(ROOT, "docs", "decisions")).map((n) => n.slice(0, 4)),
    );
    for (const e of saved) {
      for (const adr of e.adrs) {
        expect(have.has(adr), `${e.name}: ${adr}`).toBe(true);
      }
    }
  });

  it("records each assignment of the fixture plugin with its real source file, line and plugin", () => {
    const defs = "test/fixtures/plugins/audio/.agentbus";
    const assigned = saved.filter((e) => e.kind === "assignment");
    const brief = assigned.map((e) => ({
      scope: e.scope,
      name: e.name,
      file: e.file,
      plugin: e.plugin,
      strength: e.strength,
    }));
    expect(brief).toEqual([
      {
        scope: "agent:audio.mixer",
        name: "uses(edit_only(own_area,['/src/audio','/runs']))",
        file: `${defs}/agents/mixer/agent.md`,
        plugin: "audio",
        strength: "default",
      },
      {
        scope: "agent:audio.mixer",
        name: "uses(no_verify_skip)",
        file: `${defs}/plugin.md`,
        plugin: "audio",
        strength: "firm",
      },
      {
        scope: "agent:audio.reviewer",
        name: "uses(no_verify_skip)",
        file: `${defs}/plugin.md`,
        plugin: "audio",
        strength: "firm",
      },
    ]);
    for (const e of assigned) {
      const text = lines(e.file)[(e.line as number) - 1] ?? "";
      expect(text, `${e.scope} ${e.name}`).toMatch(
        e.name.includes("edit_only") ? /edit_only/ : /no_verify_skip/,
      );
    }
  });

  it("has no shipped rule/4 in agents or teams: nothing loosens", () => {
    for (const e of saved)
      expect(e.name.startsWith("rule("), e.name).toBe(false);
    const modules = saved
      .filter((e) => e.scope.includes(":") && !e.scope.startsWith("feature"))
      .map((e) => e.scope);
    // The assignments' modules are among those checked.
    expect(modules).toEqual(
      expect.arrayContaining(["agent:audio.mixer", "agent:audio.reviewer"]),
    );
    for (const module of new Set(modules)) {
      const some = rows("findall(A, clause(M:rule(A, _, _, _), _), Rows)", {
        M: module,
      });
      expect(some, module).toEqual([]);
    }
  });
});

// rules/lib/catalogue.json describes every lib_restrict/5 rule as data: its
// parameters, decisions, strengths and meaning (ADR 0154, decision 7). A plugin's
// `rules:` entry is checked against it and turned into a uses/1 term (E4). This
// test keeps the catalogue and the clauses in step, and shows that a catalogue
// entry with sample parameters gives the uses(...) terms the agents write today.
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { RULES_DIR } from "./prolog.ts";

const ROOT = join(import.meta.dirname, "..");
const AGENTS = join(ROOT, "agents");

type ParamType = "name" | "agents" | "paths";
type Entry = {
  params: { name: string; type: ParamType }[];
  decisions: string[];
  strengths: string[];
  means: string;
};
type Values = Record<string, string | string[]>;

const catalogue: Record<string, Entry> = JSON.parse(
  readFileSync(join(RULES_DIR, "lib", "catalogue.json"), "utf8"),
);

/** The arguments of a call's text, split at the commas outside any brackets. */
function topLevelArgs(text: string): string[] {
  const args: string[] = [];
  let depth = 0;
  let start = 0;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (c === "(" || c === "[") depth++;
    else if (c === ")" || c === "]") depth--;
    else if (c === "," && depth === 0) {
      args.push(text.slice(start, i).trim());
      start = i + 1;
    }
  }
  args.push(text.slice(start).trim());
  return args;
}

/**
 * The lib_restrict/5 clause heads in rules/lib/*.pl, per rule: its arity and
 * the decisions (4th argument) its clauses give. A head sits on one line.
 */
function heads(): Map<string, { arity: number; decisions: string[] }> {
  const out = new Map<string, { arity: number; decisions: Set<string> }>();
  const dir = join(RULES_DIR, "lib");
  for (const file of readdirSync(dir).filter((f) => f.endsWith(".pl"))) {
    for (const line of readFileSync(join(dir, file), "utf8").split("\n")) {
      const m = line.match(/^lib_restrict\((.*?)\)(?: :-.*|\.)$/);
      if (!m) continue;
      const [rule, , , decision] = topLevelArgs(m[1] as string);
      const call = (rule as string).match(/^(\w+)(?:\((.*)\))?$/);
      if (!call) throw new Error(`cannot read the head: ${line}`);
      const entry = out.get(call[1] as string) ?? {
        arity: call[2] ? topLevelArgs(call[2]).length : 0,
        decisions: new Set<string>(),
      };
      entry.decisions.add(decision as string);
      out.set(call[1] as string, entry);
    }
  }
  return new Map(
    [...out].map(([k, v]) => [
      k,
      { arity: v.arity, decisions: [...v.decisions].sort() },
    ]),
  );
}

/** The uses(...) lines of agents/<id>/rules/*.pl, as written. */
function agentUses(): string[] {
  const out: string[] = [];
  for (const id of readdirSync(AGENTS)) {
    let files: string[];
    try {
      files = readdirSync(join(AGENTS, id, "rules"));
    } catch {
      continue;
    }
    for (const file of files.filter((f) => f.endsWith(".pl"))) {
      const text = readFileSync(join(AGENTS, id, "rules", file), "utf8");
      for (const line of text.split("\n")) {
        if (/^uses\(/.test(line)) out.push(line.trim());
      }
    }
  }
  return out;
}

/** A Prolog atom, quoted only when it has to be (`~q`). */
const atom = (s: string): string =>
  /^[a-z][A-Za-z0-9_]*$/.test(s) ? s : `'${s.replace(/(['\\])/g, "\\$1")}'`;

/** One parameter value as a Prolog term, checked against its catalogue type. */
function term(type: ParamType, value: string | string[]): string {
  if (type === "name") {
    if (typeof value !== "string" || !/^[a-z][a-z0-9_]*$/.test(value)) {
      throw new Error(
        `a name is a lowercase word, got ${JSON.stringify(value)}`,
      );
    }
    return atom(value);
  }
  const list = Array.isArray(value) ? value : null;
  if (!list || list.some((v) => typeof v !== "string" || v === "")) {
    throw new Error(
      `${type} is a list of strings, got ${JSON.stringify(value)}`,
    );
  }
  if (type === "paths" && list.some((v) => !v.startsWith("/"))) {
    throw new Error("a path starts with /");
  }
  return `[${list.map(atom).join(", ")}]`;
}

/** The uses(...) fact for a rule and its parameter values, from the catalogue. */
function uses(rule: string, values: Values): string {
  const entry = catalogue[rule];
  if (!entry) throw new Error(`unknown rule ${rule}`);
  const names = entry.params.map((p) => p.name);
  for (const k of Object.keys(values)) {
    if (!names.includes(k)) throw new Error(`${rule} has no parameter ${k}`);
  }
  const args = entry.params.map((p) => {
    const v = values[p.name];
    if (v === undefined) throw new Error(`${rule} needs ${p.name}`);
    return term(p.type, v);
  });
  return args.length ? `uses(${rule}(${args.join(", ")})).` : `uses(${rule}).`;
}

/** Sample parameters, one per use in agents/*\/rules/*.pl. */
const SAMPLES: [string, Values][] = [
  ["edit_only", { name: "spec_only", paths: ["/runs"] }],
  ["edit_only", { name: "own_area", paths: ["/ml/curation", "/runs"] }],
  ["edit_only", { name: "own_area", paths: ["/ml/data", "/runs"] }],
  ["edit_only", { name: "own_area", paths: ["/ml/model", "/runs"] }],
  ["edit_only", { name: "own_area", paths: ["/ml/eval", "/runs"] }],
  ["edit_only", { name: "plan_only", paths: ["/runs"] }],
  ["edit_only", { name: "runs_only", paths: ["/runs"] }],
  ["edit_only", { name: "onboard_only", paths: ["/.agentbus"] }],
  [
    "delegate_only_or_ask",
    {
      name: "onboarding_delegates",
      agents: [
        "advocate",
        "onboard-researcher",
        "scout",
        "researcher",
        "builder",
      ],
    },
  ],
  [
    "delegate_only",
    { name: "onboard_researcher_delegates", agents: ["scout", "researcher"] },
  ],
  ["no_edit", { name: "advocate_read_only" }],
  ["no_edit", { name: "onboard_read_only" }],
  ["no_edit", { name: "no_code" }],
  ["no_edit", { name: "read_only" }],
  ["no_edit", { name: "no_edits" }],
  ["no_delegation", {}],
  ["no_heldout", {}],
  ["no_verify_skip", {}],
  ["search_scope", {}],
  ["heldout_ask", {}],
  [
    "delegate_only",
    { name: "asks_scout_or_researcher", agents: ["scout", "researcher"] },
  ],
  ["delegate_only", { name: "builders_only", agents: ["debugger", "lead"] }],
  [
    "delegate_only",
    { name: "fixers_only", agents: ["debugger", "lead", "builder"] },
  ],
  [
    "delegate_team_or",
    { name: "flow_agents_only", agents: ["researcher", "ux-evaluator"] },
  ],
  [
    "delegate_team_or",
    { name: "ml_agents_only", agents: ["reviewer", "researcher"] },
  ],
  ["delegate_team_or", { name: "ui_flow_agents_only", agents: ["builder"] }],
  ["delegate_team_or", { name: "eval_team_only", agents: [] }],
  ["edit_only", { name: "bughunt_only", paths: ["/bughunt"] }],
  [
    "delegate_team_or",
    {
      name: "bughunt_agents",
      agents: [
        "scout",
        "verifier",
        "debugger",
        "builder",
        "reviewer",
        "ux-evaluator",
      ],
    },
  ],
  ["local_pages_and_mockups", { name: "local_pages_only" }],
  ["local_pages", { name: "local_pages_only" }],
];

describe("rule catalogue", () => {
  it("has an entry for every lib_restrict/5 head, and no entry without one", () => {
    const found = heads();
    expect([...found.keys()].sort()).toEqual(Object.keys(catalogue).sort());
  });

  it("gives each entry as many parameters as its head has arguments", () => {
    for (const [rule, { arity }] of heads()) {
      expect(catalogue[rule]?.params.length, rule).toBe(arity);
    }
  });

  it("declares known parameter types, decisions and strengths for each entry", () => {
    for (const [rule, e] of Object.entries(catalogue)) {
      for (const p of e.params) {
        expect(["name", "agents", "paths"], `${rule}.${p.name}`).toContain(
          p.type,
        );
      }
      expect(e.decisions.length, rule).toBeGreaterThan(0);
      for (const d of e.decisions)
        expect(["allow", "ask", "deny"]).toContain(d);
      for (const s of e.strengths) {
        expect(["default", "firm", "invariant"]).toContain(s);
      }
      expect(e.means.length, rule).toBeGreaterThan(10);
      expect(e.means.endsWith("."), rule).toBe(true);
    }
  });

  it("allows invariant only for rules that give nothing but deny (ADR 0148)", () => {
    for (const [rule, e] of Object.entries(catalogue)) {
      const denyOnly = e.decisions.every((d) => d === "deny");
      expect(e.strengths.includes("invariant"), rule).toBe(denyOnly);
    }
  });

  it("gives the decisions the clauses give", () => {
    for (const [rule, { decisions }] of heads()) {
      expect([...(catalogue[rule]?.decisions ?? [])].sort(), rule).toEqual(
        decisions,
      );
    }
  });

  it("offers invariant only for rules whose clauses give nothing but deny", () => {
    for (const [rule, { decisions }] of heads()) {
      const denyOnly = decisions.every((d) => d === "deny");
      expect(catalogue[rule]?.strengths.includes("invariant"), rule).toBe(
        denyOnly,
      );
    }
  });
});

describe("rule catalogue to uses/1", () => {
  it("turns an entry with sample parameters into its uses(...) term", () => {
    expect(
      uses("edit_only", { name: "own_area", paths: ["/ml/data", "/runs"] }),
    ).toBe("uses(edit_only(own_area, ['/ml/data', '/runs'])).");
    expect(uses("no_delegation", {})).toBe("uses(no_delegation).");
  });

  it("equals the uses(...) lines the agents write today, both ways", () => {
    const made = SAMPLES.map(([rule, values]) => uses(rule, values));
    expect(new Set(made)).toEqual(new Set(agentUses()));
  });

  it("covers every catalogue entry with a sample, or one no agent uses yet", () => {
    // edit_except, no_workflows, no_channel and no_channel_posts are in the
    // library, but no agent declares them
    expect(uses("no_channel", {})).toBe("uses(no_channel).");
    expect(uses("no_channel_posts", {})).toBe("uses(no_channel_posts).");
    expect(
      uses("edit_except", { name: "keep_out", paths: ["/src/ui", "/docs"] }),
    ).toBe("uses(edit_except(keep_out, ['/src/ui', '/docs'])).");
    expect(uses("no_workflows", {})).toBe("uses(no_workflows).");
    const covered = new Set([
      ...SAMPLES.map(([rule]) => rule),
      "edit_except",
      "no_workflows",
      "no_channel",
      "no_channel_posts",
    ]);
    expect(covered).toEqual(new Set(Object.keys(catalogue)));
  });

  it("refuses a missing, extra or wrongly typed parameter", () => {
    expect(() => uses("edit_only", { name: "own_area" })).toThrow(
      /needs paths/,
    );
    expect(() => uses("no_delegation", { name: "x" })).toThrow(/no parameter/);
    expect(() => uses("no_such_rule", {})).toThrow(/unknown rule/);
    expect(() => uses("edit_only", { name: "a", paths: "/runs" })).toThrow();
    expect(() => uses("edit_only", { name: "a", paths: ["runs"] })).toThrow();
    expect(() => uses("no_edit", { name: "Bad Name" })).toThrow();
  });
});

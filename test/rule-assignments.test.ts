// A `rules:` list of plugin.md, team.md or agent.md is checked against the rule
// catalogue (rules/lib/catalogue.json) and turned into uses/1,2 clauses (ADR 0154,
// decision 7, epic E4). The reference output is test/rule-catalogue.test.ts: the
// uses(...) lines the agents write today.
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import {
  type Catalogue,
  parseRuleAssignments,
  prologAtom,
  type RuleAssignment,
  usesClause,
} from "../src/core/gate/domain/model/rule-assignments.ts";
import { AgentConfigError } from "../src/core/shared/agent-config.error.ts";
import { RULES } from "./definitions.ts";

const FILE = "plugins/audio/plugin.md";

const catalogue: Catalogue = JSON.parse(
  readFileSync(join(RULES, "lib", "catalogue.json"), "utf8"),
);

/** The clause for one `rules:` item that must be valid. */
function clause(item: unknown, options = {}): string {
  const { assignments, errors } = parseRuleAssignments(
    [item],
    catalogue,
    FILE,
    options,
  );
  expect(errors).toEqual([]);
  expect(assignments).toHaveLength(1);
  return usesClause(assignments[0] as RuleAssignment);
}

const parse = (raw: unknown, options = {}) =>
  parseRuleAssignments(raw, catalogue, FILE, options);

const HOSTILE = `/a'])). rule(_, allow, default, x). x(['`;

describe("parseRuleAssignments: valid entries", () => {
  it("reads a bare string as a rule with no parameters", () => {
    const { assignments, errors } = parse(["no_delegation"]);
    expect(errors).toEqual([]);
    expect(assignments).toEqual([
      { rule: "no_delegation", args: [], strength: "default" },
    ]);
  });

  it("reads a one-key mapping with one value per parameter, in catalogue order", () => {
    const { assignments, errors } = parse([
      { edit_only: { paths: ["/src/audio", "/runs"], name: "own_area" } },
    ]);
    expect(errors).toEqual([]);
    expect(assignments).toEqual([
      {
        rule: "edit_only",
        args: ["own_area", ["/src/audio", "/runs"]],
        strength: "default",
      },
    ]);
  });

  it("reads a null or empty value as a rule with no parameters", () => {
    const { assignments, errors } = parse([
      { no_delegation: null },
      { no_heldout: {} },
    ]);
    expect(errors).toEqual([]);
    expect(assignments.map((a) => a.rule)).toEqual([
      "no_delegation",
      "no_heldout",
    ]);
  });

  it("takes strength from the entry and leaves it out of the arguments", () => {
    const { assignments, errors } = parse([
      { edit_only: { name: "own_area", paths: ["/runs"], strength: "firm" } },
    ]);
    expect(errors).toEqual([]);
    expect(assignments[0]?.strength).toBe("firm");
    expect(assignments[0]?.args).toEqual(["own_area", ["/runs"]]);
  });

  it("returns the assignments in the order written", () => {
    const { assignments } = parse([
      "no_heldout",
      { no_edit: { name: "read_only" } },
      "no_delegation",
    ]);
    expect(assignments.map((a) => a.rule)).toEqual([
      "no_heldout",
      "no_edit",
      "no_delegation",
    ]);
  });

  it("accepts an empty list", () => {
    expect(parse([])).toEqual({ assignments: [], errors: [] });
  });

  it("accepts invariant on a deny rule", () => {
    const { assignments, errors } = parse([
      { no_edit: { name: "read_only", strength: "invariant" } },
    ]);
    expect(errors).toEqual([]);
    expect(assignments[0]?.strength).toBe("invariant");
  });

  it("accepts firm on heldout_ask", () => {
    const { assignments, errors } = parse([
      { heldout_ask: { strength: "firm" } },
    ]);
    expect(errors).toEqual([]);
    expect(assignments[0]?.strength).toBe("firm");
  });
});

describe("usesClause", () => {
  it("writes a rule with parameters as uses(rule(args)).", () => {
    expect(
      clause({ edit_only: { name: "own_area", paths: ["/ml/data", "/runs"] } }),
    ).toBe("uses(edit_only(own_area, ['/ml/data', '/runs'])).");
  });

  it("writes a rule without parameters as uses(rule).", () => {
    expect(clause("no_delegation")).toBe("uses(no_delegation).");
  });

  it("adds a non-default strength as the second argument", () => {
    expect(clause({ no_verify_skip: { strength: "firm" } })).toBe(
      "uses(no_verify_skip, firm).",
    );
    expect(
      clause({
        edit_only: { name: "own_area", paths: ["/runs"], strength: "firm" },
      }),
    ).toBe("uses(edit_only(own_area, ['/runs']), firm).");
    expect(clause({ no_delegation: { strength: "invariant" } })).toBe(
      "uses(no_delegation, invariant).",
    );
  });

  it("writes an explicit default strength like none", () => {
    expect(clause({ no_verify_skip: { strength: "default" } })).toBe(
      "uses(no_verify_skip).",
    );
  });

  it("quotes an agent id with a dot or a dash", () => {
    expect(
      clause({
        delegate_only: { name: "x", agents: ["audio.reviewer", "scout"] },
      }),
    ).toBe("uses(delegate_only(x, ['audio.reviewer', scout])).");
    expect(
      clause({
        delegate_team_or: { name: "x", agents: ["ux-evaluator", "researcher"] },
      }),
    ).toBe("uses(delegate_team_or(x, ['ux-evaluator', researcher])).");
  });
});

describe("prologAtom", () => {
  it("leaves a lowercase word bare", () => {
    expect(prologAtom("own_area")).toBe("own_area");
    expect(prologAtom("scout")).toBe("scout");
    expect(prologAtom("fooBar_9")).toBe("fooBar_9");
  });

  it("single-quotes anything else", () => {
    expect(prologAtom("/runs")).toBe("'/runs'");
    expect(prologAtom("audio.reviewer")).toBe("'audio.reviewer'");
    expect(prologAtom("Own")).toBe("'Own'");
    expect(prologAtom("")).toBe("''");
  });

  it("escapes a single quote and a backslash", () => {
    expect(prologAtom("it's")).toBe("'it\\'s'");
    expect(prologAtom("a\\b")).toBe("'a\\\\b'");
  });

  it("refuses a control character", () => {
    expect(prologAtom("fine")).toBe("fine");
    expect(() => prologAtom("a\nb")).toThrow();
    expect(() => prologAtom("a\tb")).toThrow();
    expect(() => prologAtom("a\u0000b")).toThrow();
  });
});

describe("rule catalogue samples through parseRuleAssignments and usesClause", () => {
  // Rows of SAMPLES in test/rule-catalogue.test.ts, one per parameter shape,
  // with the text agents/*/rules/*.pl write today.
  const rows: [unknown, string][] = [
    [
      { edit_only: { name: "spec_only", paths: ["/runs"] } },
      "uses(edit_only(spec_only, ['/runs'])).",
    ],
    [
      { edit_only: { name: "own_area", paths: ["/ml/curation", "/runs"] } },
      "uses(edit_only(own_area, ['/ml/curation', '/runs'])).",
    ],
    [{ no_edit: { name: "no_code" } }, "uses(no_edit(no_code))."],
    [{ no_edit: { name: "read_only" } }, "uses(no_edit(read_only))."],
    ["no_delegation", "uses(no_delegation)."],
    ["no_heldout", "uses(no_heldout)."],
    ["search_scope", "uses(search_scope)."],
    ["heldout_ask", "uses(heldout_ask)."],
    [
      {
        delegate_only: {
          name: "asks_scout_or_researcher",
          agents: ["scout", "researcher"],
        },
      },
      "uses(delegate_only(asks_scout_or_researcher, [scout, researcher])).",
    ],
    [
      {
        delegate_team_or: {
          name: "flow_agents_only",
          agents: ["researcher", "ux-evaluator"],
        },
      },
      "uses(delegate_team_or(flow_agents_only, [researcher, 'ux-evaluator'])).",
    ],
    [
      {
        delegate_team_or: { name: "ui_flow_agents_only", agents: ["builder"] },
      },
      "uses(delegate_team_or(ui_flow_agents_only, [builder])).",
    ],
    [
      { local_pages_and_mockups: { name: "local_pages_only" } },
      "uses(local_pages_and_mockups(local_pages_only)).",
    ],
    [
      { local_pages: { name: "local_pages_only" } },
      "uses(local_pages(local_pages_only)).",
    ],
  ];

  for (const [item, text] of rows) {
    it(`gives ${text}`, () => {
      expect(clause(item)).toBe(text);
    });
  }
});

describe("parseRuleAssignments: errors", () => {
  function onlyError(raw: unknown, options = {}) {
    const { assignments, errors } = parse(raw, options);
    expect(assignments).toEqual([]);
    expect(errors).toHaveLength(1);
    const error = errors[0] as AgentConfigError;
    expect(error).toBeInstanceOf(AgentConfigError);
    expect(error.file).toBe(FILE);
    return error;
  }

  it("reports rules that is not a list, on the field rules", () => {
    for (const raw of ["no_delegation", { no_delegation: null }, 3]) {
      expect(onlyError(raw).field).toBe("rules");
    }
  });

  it("reports an item that is neither a string nor a mapping", () => {
    expect(onlyError([3]).field).toBe("rules[0]");
    expect(onlyError([["x"]]).field).toBe("rules[0]");
    expect(onlyError([null]).field).toBe("rules[0]");
  });

  it("reports a mapping with no key or with more than one key", () => {
    expect(onlyError([{}]).field).toMatch(/^rules\[0\]/);
    expect(
      onlyError([{ no_delegation: null, no_heldout: null }]).field,
    ).toMatch(/^rules\[0\]/);
  });

  it("reports an unknown rule, as a string or as a key", () => {
    expect(onlyError(["no_such_rule"]).field).toMatch(/^rules\[0\]/);
    expect(onlyError([{ no_such_rule: { name: "x" } }]).field).toMatch(
      /^rules\[0\]/,
    );
  });

  it("reports a parameter the catalogue does not declare", () => {
    expect(
      onlyError([{ no_edit: { name: "read_only", extra: "x" } }]).field,
    ).toBe("rules[0].no_edit.extra");
    expect(onlyError([{ no_delegation: { name: "x" } }]).field).toBe(
      "rules[0].no_delegation.name",
    );
  });

  it("reports a missing parameter", () => {
    expect(onlyError([{ edit_only: { name: "own_area" } }]).field).toBe(
      "rules[0].edit_only.paths",
    );
    expect(onlyError(["no_edit"]).field).toBe("rules[0].no_edit.name");
    expect(onlyError([{ no_edit: null }]).field).toBe("rules[0].no_edit.name");
  });

  it("names the entry by its index in the list", () => {
    const { assignments, errors } = parse([
      "no_delegation",
      { edit_only: { name: "own_area", paths: "/runs" } },
    ]);
    expect(assignments.map((a) => a.rule)).toEqual(["no_delegation"]);
    expect(errors.map((e) => e.field)).toEqual(["rules[1].edit_only.paths"]);
    expect(errors[0]?.file).toBe(FILE);
  });

  it("reports a name that is not a string or not a lowercase word", () => {
    for (const name of [
      "Bad Name",
      "Own",
      "1abc",
      "a-b",
      "",
      "a.b",
      7,
      ["a"],
    ]) {
      expect(onlyError([{ no_edit: { name } }]).field).toBe(
        "rules[0].no_edit.name",
      );
    }
  });

  it("reports agents that are not a list of agent ids", () => {
    const bad: unknown[] = [
      "scout",
      [3],
      ["Scout"],
      ["a b"],
      ["-x"],
      ["a/b"],
      ["a.b.c"],
      ["Audio.reviewer"],
      ["audio."],
      [".reviewer"],
      ["x_y.reviewer"],
    ];
    for (const agents of bad) {
      expect(
        onlyError([{ delegate_only: { name: "x", agents } }]).field,
        JSON.stringify(agents),
      ).toBe("rules[0].delegate_only.agents");
    }
  });

  it("reports paths that are not a list of absolute, clean paths", () => {
    const bad: unknown[] = [
      "/runs",
      [3],
      ["runs"],
      ["/"],
      ["/a/../b"],
      ["/.."],
      ["/a/./b"],
      ["/."],
      ["/a//b"],
      ["/runs", "src"],
    ];
    for (const paths of bad) {
      expect(
        onlyError([{ edit_only: { name: "x", paths } }]).field,
        JSON.stringify(paths),
      ).toBe("rules[0].edit_only.paths");
    }
  });

  it("reports a strength other than default, firm or invariant", () => {
    for (const strength of ["strong", "", 1]) {
      expect(
        onlyError([{ no_delegation: { strength } }]).field,
        String(strength),
      ).toBe("rules[0].no_delegation.strength");
    }
  });

  it("reports invariant on heldout_ask, whose strengths lack it", () => {
    expect(onlyError([{ heldout_ask: { strength: "invariant" } }]).field).toBe(
      "rules[0].heldout_ask.strength",
    );
  });

  it("checks every entry: two bad ones give two errors and the good ones stay", () => {
    const { assignments, errors } = parse([
      "no_delegation",
      "no_such_rule",
      { no_edit: { name: "read_only" } },
      { edit_only: { name: "Bad Name", paths: ["/runs"] } },
      "no_heldout",
    ]);
    expect(assignments.map((a) => a.rule)).toEqual([
      "no_delegation",
      "no_edit",
      "no_heldout",
    ]);
    expect(errors).toHaveLength(2);
    expect(errors[0]?.field).toMatch(/^rules\[1\]/);
    expect(errors[1]?.field).toBe("rules[3].edit_only.name");
  });

  it("replaces the leading rules in a field name with options.field", () => {
    const options = { field: "plugins.audio.rules" };
    expect(onlyError("x", options).field).toBe("plugins.audio.rules");
    expect(
      onlyError([{ edit_only: { name: "a", paths: ["x"] } }], options).field,
    ).toBe("plugins.audio.rules[0].edit_only.paths");
  });

  it("collects errors and never throws", () => {
    expect(() => parse([undefined, 3, {}, "x", null])).not.toThrow();
    expect(parse([undefined, 3, {}, "x", null]).errors).toHaveLength(5);
  });
});

describe("parseRuleAssignments: hostile values are errors, never clauses", () => {
  const texts = [HOSTILE, ":- initialization(main).", "a\nb", "a'b", "a\\b"];

  function refused(item: unknown) {
    const { assignments, errors } = parse([item]);
    expect(assignments).toEqual([]);
    expect(errors.length).toBeGreaterThanOrEqual(1);
  }

  it("refuses such a text as a name", () => {
    for (const name of texts) refused({ no_edit: { name } });
  });

  it("refuses such a text as a path", () => {
    for (const path of [
      HOSTILE,
      `/${HOSTILE}`,
      ":- initialization(main).",
      "/a\nb",
      "/a\u0000b",
    ]) {
      refused({ edit_only: { name: "x", paths: [path] } });
      refused({ edit_only: { name: "x", paths: ["/runs", path] } });
    }
  });

  it("refuses such a text as an agent", () => {
    for (const agent of texts) {
      refused({ delegate_only: { name: "x", agents: [agent] } });
      refused({ delegate_team_or: { name: "x", agents: ["scout", agent] } });
    }
  });

  it("refuses a number or an object as a value", () => {
    for (const value of [1, 1.5, true, { a: 1 }, [[]], [{ a: 1 }]]) {
      refused({ no_edit: { name: value } });
      refused({ edit_only: { name: "x", paths: value } });
      refused({ delegate_only: { name: "x", agents: value } });
    }
  });

  it("refuses hostile text as a rule name or a strength", () => {
    refused(HOSTILE);
    refused({ [HOSTILE]: null });
    refused({ no_delegation: { strength: "firm). x(" } });
  });

  it("refuses a hostile text through the resolver too", () => {
    const { assignments, errors } = parse(
      [{ delegate_only: { name: "x", agents: [HOSTILE] } }],
      { resolveAgent: (n: string) => `audio.${n}` },
    );
    expect(assignments).toEqual([]);
    expect(errors.length).toBeGreaterThanOrEqual(1);
  });
});

describe("parseRuleAssignments: resolveAgent", () => {
  const resolveAgent = (name: string) =>
    name.includes(".") ? name : `audio.${name}`;

  it("passes each agent through the resolver and quotes its result", () => {
    expect(
      clause(
        { delegate_only: { name: "x", agents: ["reviewer", "audio.scout"] } },
        { resolveAgent },
      ),
    ).toBe("uses(delegate_only(x, ['audio.reviewer', 'audio.scout'])).");
  });

  it("leaves paths and names alone", () => {
    const seen: string[] = [];
    clause(
      { edit_only: { name: "own_area", paths: ["/runs"] } },
      {
        resolveAgent: (n: string) => {
          seen.push(n);
          return n;
        },
      },
    );
    expect(seen).toEqual([]);
  });

  it("validates the written name before calling the resolver", () => {
    const seen: string[] = [];
    const { assignments, errors } = parse(
      [{ delegate_only: { name: "x", agents: ["Bad Agent"] } }],
      {
        resolveAgent: (n: string) => {
          seen.push(n);
          return n;
        },
      },
    );
    expect(seen).toEqual([]);
    expect(assignments).toEqual([]);
    expect(errors.map((e) => e.field)).toEqual([
      "rules[0].delegate_only.agents",
    ]);
  });

  it("accepts a plugin-prefixed agent id with digits and dashes in the plugin", () => {
    expect(
      clause({
        delegate_only: { name: "x", agents: ["my-plugin2.ux-evaluator"] },
      }),
    ).toBe("uses(delegate_only(x, ['my-plugin2.ux-evaluator'])).");
  });

  it("writes the agents as written when there is no resolver", () => {
    expect(clause({ delegate_only: { name: "x", agents: ["reviewer"] } })).toBe(
      "uses(delegate_only(x, [reviewer])).",
    );
  });
});

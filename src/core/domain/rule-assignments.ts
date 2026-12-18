// `rules:` entries of plugin.md, team.md and agent.md, checked against the rule
// catalogue (rules/lib/catalogue.json) and turned into uses/1,2 clauses
// (ADR 0154, decision 7). A clause is built only from values that passed their
// catalogue type, written as quoted Prolog terms, never by pasting YAML text:
// the text is consulted, so a pasted value could append a loosening `rule/4` or
// a `:-` directive. Pure: the adapter reads the files.
import { AgentConfigError } from "./agent-config/errors.ts";

export type ParamType = "name" | "agents" | "paths";
export type Strength = "default" | "firm" | "invariant";

export type CatalogueEntry = {
  params: { name: string; type: ParamType }[];
  decisions: string[];
  strengths: string[];
  means: string;
};
export type Catalogue = Record<string, CatalogueEntry>;

/** One entry whose every value passed its catalogue type. */
export type RuleAssignment = {
  rule: string;
  /** One value per catalogue parameter, in the catalogue's order. */
  args: (string | string[])[];
  strength: Strength;
};

const STRENGTHS: readonly string[] = ["default", "firm", "invariant"];

/** A rule's or parameter's own name: a plain Prolog atom. */
const WORD = /^[a-z][a-z0-9_]*$/;
/** An agent as written: its name, or `<plugin>.<name>`. */
const AGENT = /^(?:[a-z0-9-]+\.)?[a-z][a-z0-9_-]*$/;
/** One folder name inside a path: no `.`, `..` or empty segment can pass. */
const SEGMENT = /^[A-Za-z0-9_@+~-][A-Za-z0-9._@+~-]*$/;

/** A Prolog atom as `~q` writes it: bare when it can be, else single-quoted. */
export function prologAtom(text: string): string {
  if (/^[a-z][A-Za-z0-9_]*$/.test(text)) return text;
  // biome-ignore lint/suspicious/noControlCharactersInRegex: this is the check
  if (/[\u0000-\u001f\u007f]/.test(text)) {
    throw new Error(
      `cannot quote a control character in ${JSON.stringify(text)}`,
    );
  }
  return `'${text.replace(/(['\\])/g, "\\$1")}'`;
}

/** `uses(Rule).` or `uses(Rule, Strength).` for an assignment. */
export function usesClause(a: RuleAssignment): string {
  const args = a.args.map((v) =>
    Array.isArray(v) ? `[${v.map(prologAtom).join(", ")}]` : prologAtom(v),
  );
  const rule = args.length ? `${a.rule}(${args.join(", ")})` : a.rule;
  return a.strength === "default"
    ? `uses(${rule}).`
    : `uses(${rule}, ${a.strength}).`;
}

const isMapping = (v: unknown): v is Record<string, unknown> =>
  v !== null && typeof v === "object" && !Array.isArray(v);

/**
 * Checks each entry of a `rules:` list. Problems are collected, not thrown: an
 * entry with any problem gives no assignment, the others are still checked.
 * `field` is the key's name in `file` (`rules`), `resolveAgent` turns a short
 * agent name into the id it means.
 */
export function parseRuleAssignments(
  raw: unknown,
  catalogue: Catalogue,
  file: string,
  options: { field?: string; resolveAgent?: (name: string) => string } = {},
): { assignments: RuleAssignment[]; errors: AgentConfigError[] } {
  const base = options.field ?? "rules";
  const resolve = options.resolveAgent ?? ((name: string) => name);
  const assignments: RuleAssignment[] = [];
  const errors: AgentConfigError[] = [];
  const bad = (field: string, problem: string): void => {
    errors.push(new AgentConfigError(file, field, problem));
  };
  if (raw === undefined || raw === null) return { assignments, errors };
  if (!Array.isArray(raw)) {
    bad(base, "must be a list of rules from the catalogue");
    return { assignments, errors };
  }
  for (const [i, item] of raw.entries()) {
    const at = `${base}[${i}]`;
    let rule: string;
    let given: Record<string, unknown>;
    if (typeof item === "string") {
      rule = item;
      given = {};
    } else if (isMapping(item) && Object.keys(item).length === 1) {
      rule = Object.keys(item)[0] as string;
      const value = item[rule];
      if (value === null || value === undefined) given = {};
      else if (isMapping(value)) given = value;
      else {
        bad(`${at}.${rule}`, "must be a mapping of the rule's parameters");
        continue;
      }
    } else {
      bad(at, "must be a rule name or a mapping with one rule name as its key");
      continue;
    }
    const entry = Object.hasOwn(catalogue, rule) ? catalogue[rule] : undefined;
    if (!entry) {
      bad(
        at,
        `unknown rule ${JSON.stringify(rule)} (the catalogue has ${Object.keys(catalogue).join(", ")})`,
      );
      continue;
    }
    const field = (param: string) => `${at}.${rule}.${param}`;
    const before = errors.length;
    const declared = entry.params.map((p) => p.name);
    for (const key of Object.keys(given)) {
      if (key !== "strength" && !declared.includes(key)) {
        bad(
          field(key),
          `is not a parameter of ${rule} (it takes ${declared.join(", ") || "none"})`,
        );
      }
    }
    const args: (string | string[])[] = [];
    for (const p of entry.params) {
      const value = given[p.name];
      if (value === undefined || value === null) {
        bad(field(p.name), "is required");
        continue;
      }
      const checked = checkValue(p.type, value, resolve);
      if (typeof checked === "object" && "problem" in checked) {
        bad(field(p.name), checked.problem);
      } else {
        args.push(checked);
      }
    }
    let strength: Strength = "default";
    if (given.strength !== undefined) {
      const s = given.strength;
      if (typeof s !== "string" || !STRENGTHS.includes(s)) {
        bad(field("strength"), `must be one of ${STRENGTHS.join(", ")}`);
      } else if (!entry.strengths.includes(s)) {
        bad(
          field("strength"),
          `${rule} allows ${entry.strengths.join(", ")}, not ${s}${s === "invariant" ? ` (it can give ${entry.decisions.join(", ")}, and only a rule that gives nothing but deny can be invariant)` : ""}`,
        );
      } else {
        strength = s as Strength;
      }
    }
    if (errors.length === before) assignments.push({ rule, args, strength });
  }
  return { assignments, errors };
}

/** A value of a catalogue type, or the problem with it. */
function checkValue(
  type: ParamType,
  value: unknown,
  resolveAgent: (name: string) => string,
): string | string[] | { problem: string } {
  if (type === "name") {
    return typeof value === "string" && WORD.test(value)
      ? value
      : {
          problem:
            "must be a lowercase word (a-z, 0-9 and _, starting with a letter)",
        };
  }
  const list =
    Array.isArray(value) && value.every((v) => typeof v === "string")
      ? (value as string[])
      : null;
  if (!list)
    return {
      problem: `must be a list of ${type === "agents" ? "agent ids" : "paths"}`,
    };
  if (type === "agents") {
    const wrong = list.find((a) => !AGENT.test(a));
    if (wrong !== undefined) {
      return {
        problem: `${JSON.stringify(wrong)} is not an agent id (a-z, 0-9, - and _, or <plugin>.<name>)`,
      };
    }
    return list.map(resolveAgent);
  }
  const wrong = list.find(
    (p) =>
      !p.startsWith("/") ||
      !p
        .slice(1)
        .split("/")
        .every((s) => SEGMENT.test(s)),
  );
  if (wrong !== undefined) {
    return {
      problem: `${JSON.stringify(wrong)} is not a path: it starts with / and names folders of the workspace (no ., .. or empty parts)`,
    };
  }
  return list;
}

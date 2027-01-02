// The rules browser: every rules file as an entity (core, lib, one per
// feature, team and agent) with its clauses, facts and, for a team or agent,
// the restrictions it adds. Files are read from disk and split into clauses by
// source_clauses/2 (rules/core/trace_steps.pl); the result is kept per file
// hash. Clause `index` here is the position in its file, not in the predicate.

import { readFileSync } from "node:fs";
import { join } from "node:path";
import type { AgentSpec } from "../../../core/agent/domain/model/agent-spec.ts";
import { ruleName } from "../../../core/gate/domain/model/gate-result.ts";
import type {
  ClauseRef,
  D,
  FactGroup,
  Strength,
} from "../../../core/gate/domain/model/gate-trace.ts";
import type {
  Affected,
  Entity,
  EntitySummary,
  RulesVersion,
} from "../../../core/gate/domain/model/rule-entity.ts";
import type { RuleReader } from "../../../core/gate/ports/out/rule.reader.ts";
import { factText } from "./fact-text.ts";
import { agentFacts } from "./facts.ts";
import type { PrologRules } from "./rules.ts";
import { clauseRefOf } from "./trace.ts";

type Clause = { ref: ClauseRef; text: string };
type Parsed = { clauses: Clause[]; error?: { line: number; message: string } };

const RESTRICTION_PREDS = new Set(["restrict/3", "uses/1", "uses/2", "rule/4"]);
const STRENGTHS = "default|firm|invariant";
const NAME = "'?[\\w:.\\-]+'?";

/** The repo path of a file as its wasm path (clauseRefOf's input). */
const wasmPath = (repo: string): string =>
  repo
    .replace(/^(teams|agents)\/([^/]+)\/rules\//, "/$1/$2/")
    .replace(/^rules\//, "/rules/");

const entityOf = (repo: string): string => {
  const owned = /^(teams|agents)\/([^/]+)\//.exec(repo);
  if (owned) return `${owned[1] === "teams" ? "team" : "agent"}:${owned[2]}`;
  const feature = /^rules\/features\/(.+)\.pl$/.exec(repo);
  if (feature) return `feature:${feature[1]}`;
  return repo.startsWith("rules/lib/") ? "lib" : "core";
};

const unquote = (s: string) => s.replace(/^'(.*)'$/, "$1");

export class PrologRuleReader implements RuleReader {
  /** Parsed files by repo path, valid while the hash matches. */
  private readonly cache = new Map<string, { hash: string; parsed: Parsed }>();

  constructor(
    private readonly rules: PrologRules,
    private readonly agents: () => AgentSpec[],
  ) {}

  version(): RulesVersion {
    this.rules.load();
    return this.rules.version();
  }

  agentIds(): string[] {
    return this.agents().map((s) => s.id);
  }

  entities(): EntitySummary[] {
    return this.ids().map((id) => this.summary(id));
  }

  entity(id: string): Entity | null {
    const specs = this.agents();
    return this.entityIn(id, this.ids(specs), specs);
  }

  /**
   * One entity from a snapshot of the ids and specs: affected() asks for every
   * team and agent, and loading the rules and specs again for each of them
   * made one request reload every agent's rules once per agent.
   */
  private entityIn(
    id: string,
    ids: string[],
    specs: AgentSpec[],
  ): Entity | null {
    if (!ids.includes(id)) return null;
    const files = this.filesOf(id);
    const clauses = files.flatMap((f) => this.parsedOf(f.path).clauses);
    const kind = id.split(":")[0] as Entity["kind"];
    const entity: Entity = {
      ...this.summary(id),
      files: files.map((f) => {
        const error = this.parsedOf(f.path).error;
        return {
          path: f.path,
          hash: f.hash,
          ...(error && { loadError: error }),
        };
      }),
      clauses: clauses.map((c) => ({
        ref: c.ref,
        text: c.text,
        ...ruleOf(c),
        hasCut: /(^|[^\w'])!($|[^\w'])/.test(c.text),
      })),
    };
    if (kind === "team" || kind === "agent") {
      entity.restricts = clauses
        .filter((c) => RESTRICTION_PREDS.has(c.ref.pred))
        .map((c) => restriction(c, id));
    }
    const name = id.slice(id.indexOf(":") + 1);
    if (kind === "agent") entity.facts = this.factsOf(name, specs);
    if (kind === "team") {
      entity.members = specs.filter((s) => s.team === name).map((s) => s.id);
    }
    return entity;
  }

  affected(query: { rule?: string; pred?: string }): Affected | null {
    const specs = this.agents();
    const ids = this.ids(specs);
    if (query.rule !== undefined) {
      return this.affectedRule(query.rule, ids, specs);
    }
    if (query.pred !== undefined) {
      return this.affectedPred(query.pred, ids, specs);
    }
    return null;
  }

  private affectedRule(
    rule: string,
    ids: string[],
    specs: AgentSpec[],
  ): Affected | null {
    const name = ruleName(rule);
    // A library rule shows as uses(<name>) or uses(<name>(Args)[, Strength]);
    // the name is compared as text, never built into a pattern.
    const prefix = `uses(${name}`;
    const hit = (n: string) =>
      n === name ||
      (n.startsWith(prefix) && "(,)".includes(n.charAt(prefix.length)));
    let first: { ref: ClauseRef; text: string } | undefined;
    const agents = new Map<string, string>();
    for (const id of ids.filter((i) => /^(team|agent):/.test(i))) {
      const e = this.entityIn(id, ids, specs);
      const mine = (e?.restricts ?? []).filter((r) => hit(r.name));
      if (!e || mine.length === 0) continue;
      first ??= mine[0];
      const users = id.startsWith("team:") ? (e.members ?? []) : [id.slice(6)];
      for (const u of users) if (!agents.has(u)) agents.set(u, id);
    }
    if (!first) return null;
    return {
      rule,
      clause: first.ref,
      text: first.text,
      agents: [...agents].map(([id, through]) => ({
        id,
        through,
        changed7d: {},
      })),
    };
  }

  private affectedPred(
    pred: string,
    ids: string[],
    specs: AgentSpec[],
  ): Affected | null {
    for (const id of ids.filter((i) => !/^(team|agent):/.test(i))) {
      const clause = this.filesOf(id)
        .flatMap((f) => this.parsedOf(f.path).clauses)
        .find((c) => c.ref.pred === pred || ruleOf(c).rule === pred);
      if (!clause) continue;
      return {
        rule: pred,
        clause: clause.ref,
        text: clause.text,
        agents: specs.map((s) => ({
          id: s.id,
          through: id,
          changed7d: {},
        })),
      };
    }
    return null;
  }

  /** A path of `version().files` without the prefix of its definitions folder. */
  private inner(path: string): string {
    return path.slice(this.rules.prefix.length);
  }

  private ids(specs: AgentSpec[] = this.agents()): string[] {
    this.rules.load();
    const found = new Set(
      Object.keys(this.rules.version().files).map((p) =>
        entityOf(this.inner(p)),
      ),
    );
    for (const s of specs) {
      found.add(`agent:${s.id}`);
      if (s.team) found.add(`team:${s.team}`);
    }
    found.add("core");
    const rank = (id: string) =>
      ["core", "lib", "feature", "team", "agent"].indexOf(
        id.split(":")[0] ?? "",
      );
    return [...found].sort((a, b) => rank(a) - rank(b) || (a < b ? -1 : 1));
  }

  private filesOf(id: string): { path: string; hash: string }[] {
    return Object.entries(this.rules.version().files)
      .filter(([path]) => entityOf(this.inner(path)) === id)
      .sort(([a], [b]) => (a < b ? -1 : 1))
      .map(([path, hash]) => ({ path, hash }));
  }

  private summary(id: string): EntitySummary {
    const kind = id.split(":")[0] as EntitySummary["kind"];
    const parsed = this.filesOf(id).map((f) => this.parsedOf(f.path));
    const error = parsed.find((p) => p.error)?.error?.message;
    return {
      id,
      kind,
      label:
        kind === "core" || kind === "lib"
          ? kind
          : id.slice(id.indexOf(":") + 1),
      clauseCount: parsed.reduce((n, p) => n + p.clauses.length, 0),
      ...(error && { error }),
    };
  }

  private parsedOf(path: string): Parsed {
    const hash = this.rules.version().files[path] ?? "";
    const cached = this.cache.get(path);
    if (cached?.hash === hash) return cached.parsed;
    const parsed = this.parse(path);
    this.cache.set(path, { hash, parsed });
    return parsed;
  }

  private parse(path: string): Parsed {
    let text: string;
    try {
      text = readFileSync(this.diskPath(path), "utf8");
    } catch (err) {
      return { clauses: [], error: { line: 0, message: String(err) } };
    }
    const found = this.rules.engine.once("source_clauses(T, Rows)", {
      T: text,
    });
    const rows = (Array.isArray(found?.Rows) ? found.Rows : []) as unknown[][];
    const seen = new Map<string, number>();
    const parsed: Parsed = { clauses: [] };
    for (const row of rows) {
      if (row[0] === "error") {
        parsed.error = { line: Number(row[1]), message: String(row[2]) };
        continue;
      }
      const [line, pred, body] = row as [number, string, string];
      const index = (seen.get(pred) ?? 0) + 1;
      seen.set(pred, index);
      const ref = clauseRefOf(wasmPath(this.inner(path)), line, pred, index);
      if (ref) {
        parsed.clauses.push({
          ref: { ...ref, file: path },
          text: String(body).trimEnd(),
        });
      }
    }
    return parsed;
  }

  /** Where a repo path (as in `version().files`) sits on disk. */
  private diskPath(path: string): string {
    const repo = this.inner(path);
    const owned = /^(teams|agents)\/([^/]+)\/rules\/(.+)$/.exec(repo);
    if (owned) {
      const root =
        owned[1] === "teams" ? this.rules.teamsDir : this.rules.agentsDir;
      return join(root ?? "", owned[2] ?? "", "rules", owned[3] ?? "");
    }
    return join(this.rules.dir, repo.replace(/^rules\//, ""));
  }

  private factsOf(agent: string, specs: AgentSpec[]): FactGroup[] {
    const groups = new Map<string, FactGroup>();
    for (const f of agentFacts(specs).filter((f) => f.args[0] === agent)) {
      const pred = `${f.name}/${f.args.length}`;
      const g = groups.get(pred) ?? { pred, facts: [], usedBy: [] };
      g.facts.push(factText(f));
      groups.set(pred, g);
    }
    return [...groups.values()];
  }
}

/**
 * The rule a decide_rule/4 or feature_rule/5 clause names: the `'name/arity'`
 * atom in its head (the first one; rule names are quoted there).
 */
function ruleOf(c: Clause): { rule?: string } {
  if (c.ref.pred !== "decide_rule/4" && c.ref.pred !== "feature_rule/5") {
    return {};
  }
  const head = c.text.split(/ :-\n|\.$/)[0] ?? "";
  const name = /'([a-z_][\w]*\/\d+)'/.exec(head)?.[1];
  return name ? { rule: name } : {};
}

/** A restrict/3, uses/1,2 or rule/4 clause, read from its printed text. */
function restriction(
  c: Clause,
  via: string,
): NonNullable<Entity["restricts"]>[number] {
  const { text, ref } = c;
  const base = { ref, text, via };
  const restrict = new RegExp(
    `^restrict\\((.*?), (allow|ask|deny), (${NAME})\\)(?: :-|\\.)`,
    "s",
  ).exec(text);
  if (restrict) {
    return {
      ...base,
      name: unquote(restrict[3] ?? ""),
      decision: restrict[2] as D,
      form: "restrict",
      strength: "default",
    };
  }
  const rule = new RegExp(
    `^rule\\((.*?), (allow|ask|deny), (${STRENGTHS}), (${NAME})\\)(?: :-|\\.)`,
    "s",
  ).exec(text);
  if (rule) {
    return {
      ...base,
      name: unquote(rule[4] ?? ""),
      decision: rule[2] as D,
      form: "rule",
      strength: rule[3] as Strength,
    };
  }
  const uses = new RegExp(
    `^uses\\((.*?)(?:, (${STRENGTHS}))?\\)(?: :-|\\.)`,
    "s",
  ).exec(text);
  return {
    ...base,
    name: `uses(${uses?.[1] ?? "?"})`,
    decision: null,
    form: "uses",
    strength: (uses?.[2] as Strength | undefined) ?? "default",
  };
}

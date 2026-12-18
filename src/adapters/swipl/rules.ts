// The rules folder, loaded into the engine and re-consulted when a file
// changes (ADR 0034), and each agent's own `agents/<id>/rules/*.pl` in its
// module (ADR 0083). Edits apply on the next decision, like agent.md.
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import type { PrologEngine } from "./engine.ts";

/** Thrown by `load()` while the rules do not load; already printed once. */
export class RulesLoadError extends Error {}

/**
 * The rule files in `dir`, with their path below it (`core/gate.pl`). Files
 * at the top come first, then `lib/`, `core/`, `features/` (the load order),
 * then other folders; each sorted. `nested: false` reads the top level only
 * (an agent's rules folder).
 */
export function readRules(
  dir: string,
  nested = true,
): { name: string; text: string }[] {
  return ruleNames(dir, nested).map((name) => ({
    name,
    text: readFileSync(join(dir, name), "utf8"),
  }));
}

const FOLDER_ORDER = ["", "lib", "core", "features"];

const folderRank = (name: string): number => {
  const slash = name.indexOf("/");
  const i = FOLDER_ORDER.indexOf(slash === -1 ? "" : name.slice(0, slash));
  return i === -1 ? FOLDER_ORDER.length : i;
};

/** The paths of the rule files in `dir`, in load order (see `readRules`). */
export function ruleNames(dir: string, nested = true, below = ""): string[] {
  const names: string[] = [];
  for (const e of readdirSync(join(dir, below), { withFileTypes: true })) {
    const name = below ? `${below}/${e.name}` : e.name;
    if (e.isDirectory() && nested) names.push(...ruleNames(dir, nested, name));
    else if (e.isFile() && e.name.endsWith(".pl")) names.push(name);
  }
  return names.sort(
    (a, b) => folderRank(a) - folderRank(b) || (a < b ? -1 : 1),
  );
}

/** Names, sizes and modification times: changes when any file does. */
function signature(dir: string, nested = true): string {
  return ruleNames(dir, nested)
    .map((name) => {
      const { size, mtimeMs } = statSync(join(dir, name));
      return `${name}:${size}:${mtimeMs}`;
    })
    .join("|");
}

const sha256 = (text: string): string =>
  createHash("sha256").update(text).digest("hex");

/** The version of the rule files consulted: a hash over all, and one per repo path. */
export type RulesVersion = { hash: string; files: Record<string, string> };

export class PrologRules {
  #signature: string | null = null;
  #error: RulesLoadError | null = null;
  /** sha256 of each global rules file consulted, by repo path. */
  #hashes: Record<string, string> = {};
  /** Files consulted so far, so a removed one can be consulted empty. */
  #files: string[] = [];
  /** Per agent or team with a rules folder: signature, files loaded, error. */
  #agents = new Map<string, Loaded>();
  #teams = new Map<string, Loaded>();
  /** Per plugin whose `rules:` do not load: the error its agents and teams fail with. */
  #pluginErrors = new Map<string, RulesLoadError>();

  constructor(
    readonly engine: PrologEngine,
    readonly dir: string,
    /** Where agent folders live; their `rules/` are loaded when given. */
    readonly agentsDir?: string,
    /** Where team folders live; their `rules/` are loaded when given. */
    readonly teamsDir?: string,
    /**
     * The `rules:` of plugins, teams and agents as generated uses/1,2 files
     * (ADR 0154); each is consulted into its module beside the folder's own
     * .pl files. Called on every `load()`.
     */
    readonly assigned?: () => Assignments,
  ) {}

  /**
   * Throws a `RulesLoadError` while this agent's own rules do not load, so
   * its decisions fail closed; other agents are not affected (ADR 0083). The
   * same while its plugin's `rules:` do not load (ADR 0154).
   */
  checkAgent(id: string): void {
    const error = this.#agents.get(id)?.error;
    if (error) throw error;
    this.#checkPlugin(id);
  }

  /**
   * Throws a `RulesLoadError` while this team's rules do not load, so every
   * member's decisions fail closed; other teams are not affected (ADR 0147).
   */
  checkTeam(id: string): void {
    const error = this.#teams.get(id)?.error;
    if (error) throw error;
    this.#checkPlugin(id);
  }

  /** A plugin's agents and teams are `<plugin>.<name>`; core's have no dot. */
  #checkPlugin(id: string): void {
    const dot = id.indexOf(".");
    const error =
      dot > 0 ? this.#pluginErrors.get(id.slice(0, dot)) : undefined;
    if (error) throw error;
  }

  /** The version of every global, team and agent rules file loaded. */
  version(): RulesVersion {
    const files = { ...this.#hashes };
    for (const [kind, loaded] of [
      ["agents", this.#agents],
      ["teams", this.#teams],
    ] as const) {
      for (const [id, l] of loaded) {
        for (const [name, hash] of Object.entries(l.hashes)) {
          files[`${kind}/${id}/rules/${name}`] = hash;
        }
      }
    }
    const lines = Object.entries(files)
      .sort(([a], [b]) => (a < b ? -1 : 1))
      .map(([path, hash]) => `${path}:${hash}`);
    return { hash: sha256(lines.join("\n")), files };
  }

  /**
   * Consult the rules if they changed since the last call. Throws a
   * `RulesLoadError` while they do not load; the error prints once per change.
   */
  load(): void {
    let sig: string;
    try {
      sig = signature(this.dir);
    } catch (err) {
      sig = `unreadable: ${String(err)}`;
    }
    if (sig !== this.#signature) {
      this.#signature = sig;
      this.#error = null;
      let files: { name: string; text: string }[] = [];
      try {
        files = readRules(this.dir);
        const names = new Set(files.map((f) => f.name));
        const gone = this.#files.filter((n) => !names.has(n));
        this.engine.consult([
          ...gone.map((name) => ({ name, text: "" })),
          ...files,
        ]);
        this.#hashes = hashesOf(files, "rules/");
      } catch (err) {
        this.#error = new RulesLoadError(String(err));
        process.stderr.write(`rules: rules_error: ${this.#error.message}\n`);
      }
      // After an error, keep every name, so the next load can still empty them.
      this.#files = this.#error
        ? [...new Set([...this.#files, ...files.map((f) => f.name)])]
        : files.map((f) => f.name);
    }
    if (this.#error) throw this.#error;
    const { rules: assigned, errors } = this.assigned?.() ?? {
      rules: [],
      errors: new Map(),
    };
    this.#setPluginErrors(errors);
    if (this.agentsDir || assigned.some((a) => a.kind === "agent")) {
      this.#loadFolders("agent", this.agentsDir, assigned);
    }
    if (this.teamsDir || assigned.some((a) => a.kind === "team")) {
      this.#loadFolders("team", this.teamsDir, assigned);
    }
  }

  /**
   * The load errors of each plugin's `rules:`, as the error its agents' and
   * teams' decisions fail closed with; printed once per change, not per decision.
   */
  #setPluginErrors(errors: ReadonlyMap<string, readonly Error[]>): void {
    const next = new Map<string, RulesLoadError>();
    for (const [plugin, list] of errors) {
      if (plugin === "core" || list.length === 0) continue;
      const text = list.map((e) => e.message).join("\n");
      const before = this.#pluginErrors.get(plugin);
      const error =
        before?.message === `plugins/${plugin}/rules: ${text}`
          ? before
          : new RulesLoadError(`plugins/${plugin}/rules: ${text}`);
      if (error !== before) {
        process.stderr.write(`rules: rules_error: ${error.message}\n`);
      }
      next.set(plugin, error);
    }
    this.#pluginErrors = next;
  }

  /**
   * Reconsult each agent (or team) in `root`, or with assigned rules, whose
   * rules changed; a removed file is consulted empty.
   */
  #loadFolders(
    kind: Kind,
    root: string | undefined,
    assigned: Assigned[],
  ): void {
    const loaded = kind === "agent" ? this.#agents : this.#teams;
    const extra = new Map(
      assigned.filter((a) => a.kind === kind).map((a) => [a.id, a.file]),
    );
    const seen = new Set<string>();
    const ids = new Set([
      ...(root ? foldersWithRules(root) : []),
      ...extra.keys(),
    ]);
    for (const id of ids) {
      seen.add(id);
      const folder = root && existsSync(join(root, id, "rules"));
      this.#loadFolder(
        kind,
        id,
        folder && root ? join(root, id, "rules") : null,
        extra.get(id),
      );
    }
    for (const id of [...loaded.keys()]) {
      if (!seen.has(id)) this.#loadFolder(kind, id, null);
    }
  }

  #loadFolder(
    kind: Kind,
    id: string,
    dir: string | null,
    generated?: { name: string; text: string },
  ): void {
    const loaded = kind === "agent" ? this.#agents : this.#teams;
    let sig: string;
    try {
      sig = dir ? signature(dir, false) : "";
    } catch (err) {
      sig = `unreadable: ${String(err)}`;
    }
    // The generated file has no mtime: its text is its signature.
    if (generated) sig += `|${generated.name}:${sha256(generated.text)}`;
    const before = loaded.get(id);
    if (before?.signature === sig) return;
    let files: { name: string; text: string }[] = [];
    let error: RulesLoadError | null = null;
    try {
      files = [
        ...(dir ? readRules(dir, false) : []),
        ...(generated ? [generated] : []),
      ];
      const names = new Set(files.map((f) => f.name));
      const gone = (before?.files ?? []).filter((n) => !names.has(n));
      const all = [...gone.map((name) => ({ name, text: "" })), ...files];
      if (kind === "agent") this.engine.consultAgent(id, all);
      else this.engine.consultTeam(id, all);
    } catch (err) {
      error = new RulesLoadError(`${kind}s/${id}/rules: ${String(err)}`);
      process.stderr.write(`rules: rules_error: ${error.message}\n`);
    }
    // After an error, keep every name, so the next load can still empty them.
    const names = error
      ? [...new Set([...(before?.files ?? []), ...files.map((f) => f.name)])]
      : files.map((f) => f.name);
    if (sig === "" && !error) loaded.delete(id);
    else {
      const hashes = error ? (before?.hashes ?? {}) : hashesOf(files, "");
      loaded.set(id, { signature: sig, files: names, error, hashes });
    }
  }
}

type Kind = "agent" | "team";

/** The `rules:` of plugins, teams and agents, and the load errors by plugin id (`core` for core's own). */
export type Assignments = {
  rules: Assigned[];
  errors: ReadonlyMap<string, readonly Error[]>;
};

/** A generated rules file for one agent's or team's module. */
export type Assigned = {
  kind: Kind;
  id: string;
  file: { name: string; text: string };
};
type Loaded = {
  signature: string;
  files: string[];
  error: RulesLoadError | null;
  /** sha256 of each file loaded, by name in the folder. */
  hashes: Record<string, string>;
};

function hashesOf(
  files: { name: string; text: string }[],
  prefix: string,
): Record<string, string> {
  return Object.fromEntries(
    files.map((f) => [prefix + f.name, sha256(f.text)]),
  );
}

/** Folders under `root` (agents or teams) that have a `rules/` folder. */
function foldersWithRules(root: string): string[] {
  try {
    return readdirSync(root, { withFileTypes: true })
      .filter((e) => e.isDirectory() && existsSync(join(root, e.name, "rules")))
      .map((e) => e.name)
      .sort();
  } catch {
    return [];
  }
}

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

/**
 * Names, sizes and modification times: changes when any file does. For the
 * rules folder (`nested`) it also covers the plugin registry `data/plugins.json`
 * next to it and the rule-bearing files of the enabled plugins in it
 * (`plugin.md`, `agent.md`, `team.md`, any `.pl`), so a plugin change re-consults
 * (ADR 0154, decision 5).
 */
function signature(dir: string, nested = true): string {
  const files = ruleNames(dir, nested)
    .map((name) => {
      const { size, mtimeMs } = statSync(join(dir, name));
      return `${name}:${size}:${mtimeMs}`;
    })
    .join("|");
  if (!nested) return files;
  const registry = join(dir, "..", "data", "plugins.json");
  return [files, ...pluginParts(registry)].join("|");
}

/** The registry file's mtime and each enabled plugin's rule-bearing files, as signature parts. */
function pluginParts(registry: string): string[] {
  const stamp = (file: string): string => {
    try {
      const { size, mtimeMs } = statSync(file);
      return `${file}:${size}:${mtimeMs}`;
    } catch {
      return `${file}:-`;
    }
  };
  if (!existsSync(registry)) return [];
  const parts = [stamp(registry)];
  let rows: unknown;
  try {
    rows = (JSON.parse(readFileSync(registry, "utf8")) as { plugins?: unknown })
      .plugins;
  } catch {
    return parts;
  }
  if (!Array.isArray(rows)) return parts;
  for (const row of rows as { path?: unknown; enabled?: unknown }[]) {
    if (row?.enabled !== true || typeof row.path !== "string") continue;
    parts.push(...pluginRuleFiles(join(row.path, ".agentbus")).map(stamp));
  }
  return parts;
}

/** The manifest, each agent's `agent.md`, each team's `team.md` and every `.pl` in their rules folders. */
function pluginRuleFiles(defs: string): string[] {
  const files = [join(defs, "plugin.md")];
  for (const [kind, manifest] of [
    ["agents", "agent.md"],
    ["teams", "team.md"],
  ] as const) {
    let entries: string[];
    try {
      entries = readdirSync(join(defs, kind), { withFileTypes: true })
        .filter((e) => e.isDirectory())
        .map((e) => e.name)
        .sort();
    } catch {
      continue;
    }
    for (const name of entries) {
      const folder = join(defs, kind, name);
      files.push(join(folder, manifest));
      try {
        files.push(
          ...ruleNames(join(folder, "rules"), false).map((n) =>
            join(folder, "rules", n),
          ),
        );
      } catch {
        // No rules folder: nothing to add.
      }
    }
  }
  return files;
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

  constructor(
    readonly engine: PrologEngine,
    readonly dir: string,
    /** Where agent folders live; their `rules/` are loaded when given. */
    readonly agentsDir?: string,
    /** Where team folders live; their `rules/` are loaded when given. */
    readonly teamsDir?: string,
  ) {}

  /**
   * Throws a `RulesLoadError` while this agent's own rules do not load, so
   * its decisions fail closed; other agents are not affected (ADR 0083).
   */
  checkAgent(id: string): void {
    const error = this.#agents.get(id)?.error;
    if (error) throw error;
  }

  /**
   * Throws a `RulesLoadError` while this team's rules do not load, so every
   * member's decisions fail closed; other teams are not affected (ADR 0147).
   */
  checkTeam(id: string): void {
    const error = this.#teams.get(id)?.error;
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
    if (this.agentsDir) this.#loadFolders("agent", this.agentsDir);
    if (this.teamsDir) this.#loadFolders("team", this.teamsDir);
  }

  /**
   * Reconsult each agent (or team) in `root` whose rules changed; a removed
   * file is consulted empty.
   */
  #loadFolders(kind: Kind, root: string): void {
    const loaded = kind === "agent" ? this.#agents : this.#teams;
    const seen = new Set<string>();
    for (const id of foldersWithRules(root)) {
      seen.add(id);
      this.#loadFolder(kind, id, join(root, id, "rules"));
    }
    for (const id of [...loaded.keys()]) {
      if (!seen.has(id)) this.#loadFolder(kind, id, null);
    }
  }

  #loadFolder(kind: Kind, id: string, dir: string | null): void {
    const loaded = kind === "agent" ? this.#agents : this.#teams;
    let sig: string;
    try {
      sig = dir ? signature(dir, false) : "";
    } catch (err) {
      sig = `unreadable: ${String(err)}`;
    }
    const before = loaded.get(id);
    if (before?.signature === sig) return;
    let files: { name: string; text: string }[] = [];
    let error: RulesLoadError | null = null;
    try {
      files = dir ? readRules(dir, false) : [];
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

// The rules folder, loaded into the engine and re-consulted when a file
// changes (ADR 0034), and each agent's own `agents/<id>/rules/*.pl` in its
// module (ADR 0083). Edits apply on the next decision, like agent.md.
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import type { PrologEngine } from "./engine.ts";

/** Thrown by `load()` while the rules do not load; already printed once. */
export class RulesLoadError extends Error {}

/** The rule files in `dir`, sorted by name. */
export function readRules(dir: string): { name: string; text: string }[] {
  return ruleNames(dir).map((name) => ({
    name,
    text: readFileSync(join(dir, name), "utf8"),
  }));
}

const ruleNames = (dir: string) =>
  readdirSync(dir)
    .filter((name) => name.endsWith(".pl"))
    .sort();

/** Names, sizes and modification times: changes when any file does. */
function signature(dir: string): string {
  return ruleNames(dir)
    .map((name) => {
      const { size, mtimeMs } = statSync(join(dir, name));
      return `${name}:${size}:${mtimeMs}`;
    })
    .join("|");
}

export class PrologRules {
  #signature: string | null = null;
  #error: RulesLoadError | null = null;
  /** Per agent with a rules folder: its signature, files loaded, and error. */
  #agents = new Map<
    string,
    { signature: string; files: string[]; error: RulesLoadError | null }
  >();

  constructor(
    readonly engine: PrologEngine,
    readonly dir: string,
    /** Where agent folders live; their `rules/` are loaded when given. */
    readonly agentsDir?: string,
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
      try {
        this.engine.consult(readRules(this.dir));
      } catch (err) {
        this.#error = new RulesLoadError(String(err));
        process.stderr.write(`rules: rules_error: ${this.#error.message}\n`);
      }
    }
    if (this.#error) throw this.#error;
    if (this.agentsDir) this.#loadAgents(this.agentsDir);
  }

  /** Reconsult each agent whose rules changed; a removed file is consulted empty. */
  #loadAgents(agentsDir: string): void {
    const seen = new Set<string>();
    for (const id of agentsWithRules(agentsDir)) {
      seen.add(id);
      this.#loadAgent(id, join(agentsDir, id, "rules"));
    }
    for (const id of [...this.#agents.keys()]) {
      if (!seen.has(id)) this.#loadAgent(id, null);
    }
  }

  #loadAgent(id: string, dir: string | null): void {
    let sig: string;
    try {
      sig = dir ? signature(dir) : "";
    } catch (err) {
      sig = `unreadable: ${String(err)}`;
    }
    const before = this.#agents.get(id);
    if (before?.signature === sig) return;
    let files: { name: string; text: string }[] = [];
    let error: RulesLoadError | null = null;
    try {
      files = dir ? readRules(dir) : [];
      const names = new Set(files.map((f) => f.name));
      const gone = (before?.files ?? []).filter((n) => !names.has(n));
      this.engine.consultAgent(id, [
        ...gone.map((name) => ({ name, text: "" })),
        ...files,
      ]);
    } catch (err) {
      error = new RulesLoadError(`agents/${id}/rules: ${String(err)}`);
      process.stderr.write(`rules: rules_error: ${error.message}\n`);
    }
    // After an error, keep every name, so the next load can still empty them.
    const loaded = error
      ? [...new Set([...(before?.files ?? []), ...files.map((f) => f.name)])]
      : files.map((f) => f.name);
    if (sig === "" && !error) this.#agents.delete(id);
    else this.#agents.set(id, { signature: sig, files: loaded, error });
  }
}

/** Agent folders under `agentsDir` that have a `rules/` folder. */
function agentsWithRules(agentsDir: string): string[] {
  try {
    return readdirSync(agentsDir, { withFileTypes: true })
      .filter(
        (e) => e.isDirectory() && existsSync(join(agentsDir, e.name, "rules")),
      )
      .map((e) => e.name)
      .sort();
  } catch {
    return [];
  }
}

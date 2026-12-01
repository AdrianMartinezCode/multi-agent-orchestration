// The rules folder, loaded into the engine and re-consulted when a file
// changes (ADR 0034). Edits apply on the next decision, like agent.md.
import { readdirSync, readFileSync, statSync } from "node:fs";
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

  constructor(
    readonly engine: PrologEngine,
    readonly dir: string,
  ) {}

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
  }
}

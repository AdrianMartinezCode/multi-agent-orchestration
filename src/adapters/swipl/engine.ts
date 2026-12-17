// SWI-Prolog (swipl-wasm) inside the Node process. One engine per process
// (ADR 0031). JS values reach Prolog only as query bindings, never spliced
// into Prolog text, and every error throws so callers can fail closed.
import SWIPL from "swipl-wasm";

import type { Fact, PlValue } from "../../core/domain/gate.ts";

export type { Fact, PlValue };

/** The variables a successful query bound, by name. */
export type Bindings = Record<string, unknown>;

type Answer = { success?: boolean; error?: boolean; message?: string };
type Module = Awaited<ReturnType<typeof SWIPL>>;

const RULES_DIR = "/rules";
const AGENTS_DIR = "/agents";
/** A global rules file: at the top, or in `core/`, `lib/` or `features/`. */
const GLOBAL_FILE = /^(?:(?:core|lib|features)\/)?[\w.-]+\.pl$/;
/** An agent's rules file: its folder is flat. */
const AGENT_FILE = /^[\w.-]+\.pl$/;

/** The module an agent's own rules live in (ADR 0083); `gate.pl` builds the same name. */
export const agentModule = (id: string) => `agent:${id}`;

/** A query variable left unbound comes back as `{ $t: "v" }`. */
const isUnbound = (value: unknown): boolean =>
  typeof value === "object" &&
  value !== null &&
  (value as { $t?: unknown }).$t === "v";

export class PrologEngine {
  /** Lines swipl prints to stderr while a consult runs; null otherwise. */
  #captured: string[] | null = null;
  /** Fact predicates asserted so far, as `name/arity`. */
  #asserted = new Map<string, Fact>();
  #swipl!: Module;

  private constructor() {}

  static async start(): Promise<PrologEngine> {
    const engine = new PrologEngine();
    engine.#swipl = await SWIPL({
      arguments: ["-q"],
      print: (text: string) => process.stdout.write(`${text}\n`),
      printErr: (text: string) => engine.#stderr(text),
    });
    engine.#swipl.FS.mkdir(RULES_DIR);
    engine.#swipl.FS.mkdir(AGENTS_DIR);
    return engine;
  }

  /**
   * Load rule files, replacing earlier clauses from a file of the same name.
   * Throws with Prolog's message when a file does not load cleanly (swipl
   * itself only prints the error and skips the clause).
   */
  consult(files: { name: string; text: string }[]): void {
    for (const { name, text } of files) {
      this.#consultFile(
        RULES_DIR,
        name,
        text,
        "consult(File)",
        {},
        GLOBAL_FILE,
      );
    }
  }

  /**
   * Load an agent's rule files into the module `agent:<id>` (ADR 0083), so
   * its clauses never clash with another agent's. Same file rules as
   * `consult`; consulting a file empty removes its clauses.
   */
  consultAgent(id: string, files: { name: string; text: string }[]): void {
    if (!/^[\w.-]+$/.test(id)) throw new Error(`bad agent id: ${id}`);
    const dir = `${AGENTS_DIR}/${id}`;
    if (!this.#swipl.FS.analyzePath(dir).exists) this.#swipl.FS.mkdir(dir);
    // restrict/3 may span several files (ADR 0087): without this, each file
    // consulted would replace the clauses of the one before.
    this.once("multifile(M:restrict/3)", { M: agentModule(id) });
    // uses/1 declares library rules (ADR 0147). Dynamic too, so an agent that
    // declares none never raises an existence error.
    this.once("dynamic(M:uses/1), multifile(M:uses/1)", {
      M: agentModule(id),
    });
    for (const { name, text } of files) {
      this.#consultFile(
        dir,
        name,
        text,
        "M:consult(File)",
        { M: agentModule(id) },
        AGENT_FILE,
      );
    }
  }

  #consultFile(
    dir: string,
    name: string,
    text: string,
    goal: string,
    bindings: Record<string, PlValue>,
    allowed: RegExp,
  ): void {
    if (!allowed.test(name)) {
      throw new Error(`bad rules file name: ${name}`);
    }
    const path = `${dir}/${name}`;
    this.#mkdirs(path.slice(0, path.lastIndexOf("/")));
    this.#swipl.FS.writeFile(path, text);
    this.#captured = [];
    try {
      this.once(goal, { ...bindings, File: path });
      const errors = this.#captured.filter((l) => l.startsWith("ERROR"));
      if (errors.length > 0) throw new Error(errors.join("\n"));
    } finally {
      this.#captured = null;
    }
  }

  /** Create `dir` and the folders above it that do not exist yet. */
  #mkdirs(dir: string): void {
    let path = "";
    for (const part of dir.split("/").filter(Boolean)) {
      path += `/${part}`;
      if (!this.#swipl.FS.analyzePath(path).exists) this.#swipl.FS.mkdir(path);
    }
  }

  /**
   * Run `goal` once. `goal` is a constant in our code; values go in
   * `bindings`. Returns the bindings, or null when the goal fails.
   * Throws on a Prolog error (unknown predicate, exception).
   */
  once(goal: string, bindings: Record<string, PlValue> = {}): Bindings | null {
    const answer = this.#swipl.prolog.query(goal, bindings).once() as Answer;
    if (answer.error) throw new Error(answer.message ?? "prolog error");
    if (!answer.success) return null;
    const bound: Bindings = {};
    for (const [name, value] of Object.entries(answer)) {
      if (name === "$tag" || name === "success" || isUnbound(value)) continue;
      bound[name] = value;
    }
    return bound;
  }

  /**
   * Replace all facts: retract every fact predicate asserted before or in
   * this call, then assert each fact, built from bindings.
   */
  assertFacts(facts: Fact[]): void {
    for (const f of facts) {
      this.#asserted.set(`${f.name}/${f.args.length}`, f);
    }
    const heads = [...this.#asserted.values()].map((f) => [
      f.name,
      f.args.length,
    ]);
    this.once(
      "forall(member([N, A], Heads), (functor(H, N, A), retractall(H)))",
      { Heads: heads },
    );
    this.once("forall(member(L, Facts), (F =.. L, assertz(F)))", {
      Facts: facts.map((f) => [f.name, ...f.args]),
    });
  }

  #stderr(text: string): void {
    if (this.#captured) this.#captured.push(text);
    else process.stderr.write(`${text}\n`);
  }
}

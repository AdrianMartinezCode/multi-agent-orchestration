// The cases of one target at a git ref of the server repository (ADR 0168 §2):
// `git ls-tree` and `git show`, never a checkout, so a designer's branch can be
// run before it lands. Only core agents and teams: a plugin lives in another
// repo, and held-out cases live outside every repo (ADR 0167).
import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { AgentConfigError } from "../../../core/domain/agent-config/errors.ts";
import { HOLDOUT_FOLDER, SUITES } from "../domain/case.ts";
import type { CasesAt } from "../ports/runner.ts";
import { addCase, type CaseLoad } from "./cases.ts";
import { isSafeRef, resolveRef } from "./eval-git.ts";

/** An agent id, or `team:<id>`; no dots (a plugin's `<plugin>.<name>`) and no path characters. */
const CORE_TARGET = /^(team:)?[A-Za-z0-9][A-Za-z0-9_-]*$/;

const SUITE_FOLDERS: readonly string[] = SUITES;

const git = (dir: string, ...args: string[]): string =>
  execFileSync("git", ["-C", dir, ...args], {
    encoding: "utf8",
    stdio: "pipe",
    maxBuffer: 16 * 1024 * 1024,
  });

/** The cases of `target` at `ref` in the repo at `dir`, with the commit and tree read; or why not. */
export function loadCasesAt(
  dir: string,
  ref: string,
  target: string,
): (CaseLoad & { sha: string; tree: string }) | { error: string } {
  if (!CORE_TARGET.test(target)) {
    return {
      error: `a ref reads the cases of a core agent or team, not '${target}'`,
    };
  }
  if (!isSafeRef(ref)) return { error: `'${ref}' is not a git ref we read` };
  const at = resolveRef(dir, ref);
  if (!at) return { error: `no commit '${ref}' in the server repository` };

  const owner = target.startsWith("team:")
    ? `teams/${target.slice(5)}`
    : `agents/${target}`;
  const load: CaseLoad = { cases: [], errors: [] };
  let listing: string;
  try {
    listing = git(
      dir,
      "ls-tree",
      "-r",
      "--name-only",
      at.sha,
      "--",
      `${owner}/evals`,
    );
  } catch (err) {
    return {
      error: `cannot read ${owner}/evals at ${ref}: ${(err as Error).message}`,
    };
  }
  const skipped = new Set<string>();
  for (const path of listing.split("\n").filter((p) => p !== "")) {
    // `<owner>/evals/<folder>/<case>.md`, nothing deeper.
    const rest = path.slice(`${owner}/evals/`.length).split("/");
    const [folder, name] = rest;
    if (rest.length !== 2 || !folder || !name?.endsWith(".md")) continue;
    if (!SUITE_FOLDERS.includes(folder)) {
      // As `loadCases` does: a held-out or unknown folder is named once, never loaded.
      if (!skipped.has(folder)) {
        skipped.add(folder);
        load.errors.push(
          new AgentConfigError(
            join(dir, owner, "evals", folder),
            null,
            folder === HOLDOUT_FOLDER
              ? `held-out cases live in <data>/${HOLDOUT_FOLDER}/<target>/, outside the repo; not loaded`
              : `is not a suite folder (expected ${SUITE_FOLDERS.join(", ")}); its cases are not loaded`,
          ),
        );
      }
      continue;
    }
    const file = join(dir, path);
    try {
      addCase(
        file,
        git(dir, "show", `${at.sha}:./${path}`),
        { target, heldout: false },
        load,
      );
    } catch (err) {
      load.errors.push(
        new AgentConfigError(file, null, (err as Error).message),
      );
    }
  }
  load.cases.sort((a, b) => a.id.localeCompare(b.id));
  return { ...load, sha: at.sha, tree: at.tree };
}

/** The `casesAt` a service uses: the repo at `dir` is the server's checkout. */
export const casesAtOf =
  (dir: string): CasesAt =>
  (ref, target) => {
    const out = loadCasesAt(dir, ref, target);
    return "error" in out
      ? out
      : { cases: out.cases, sha: out.sha, tree: out.tree };
  };

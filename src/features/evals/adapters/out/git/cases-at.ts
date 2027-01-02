// The cases of one target at a git ref of the server repository (ADR 0168 §2):
// `git ls-tree` and `git show`, never a checkout, so a designer's branch can be
// run before it lands. Only core agents and teams: a plugin lives in another
// repo, and held-out cases live outside every repo (ADR 0167). Also whether one
// case or rubric file parses at a commit, asked before a branch is approved.
import { execFileSync } from "node:child_process";
import { join } from "node:path";
import { repoRootOf } from "../../../../../core/plugin/domain/model/plugin-root.ts";
import { splitFrontmatter } from "../../../../../adapters/out/definitions/frontmatter.ts";
import {
  namesTeam,
  TEAM_PREFIX,
} from "../../../../../core/agent/domain/model/team-address.ts";
import { AgentConfigError } from "../../../../../core/shared/agent-config.error.ts";
import {
  HOLDOUT_FOLDER,
  parseCase,
  SUITES,
} from "../../../domain/model/case.ts";
import { parseRubric } from "../../../domain/model/rubric.ts";
import type { EvalVersionGateway } from "../../../ports/out/eval-version.gateway.ts";
import { addCase, type CaseLoad } from "../fs/cases.ts";
import { isSafeRef, resolveRef } from "./eval-git.ts";

/** An agent id, or `team:<id>`; no dots (a plugin's `<plugin>.<name>`) and no path characters. */
const CORE_TARGET = new RegExp(`^(${TEAM_PREFIX})?[A-Za-z0-9][A-Za-z0-9_-]*$`);

const SUITE_FOLDERS: readonly string[] = SUITES;

const git = (dir: string, ...args: string[]): string =>
  execFileSync("git", ["-C", dir, ...args], {
    encoding: "utf8",
    stdio: "pipe",
    maxBuffer: 16 * 1024 * 1024,
  });

/**
 * Where the definitions are in commit `sha`: `dir`, or the repo root for a
 * commit from before they moved under `agentbus/` (ADR 0231).
 */
const definitionsAt = (dir: string, sha: string): string =>
  git(dir, "ls-tree", "--name-only", sha, "--", "agents") === ""
    ? repoRootOf(dir)
    : dir;

/** The cases of `target` at `ref` of the definitions in `dir`, with the commit and tree read; or why not. */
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

  const owner = namesTeam(target)
    ? `teams/${target.slice(TEAM_PREFIX.length)}`
    : `agents/${target}`;
  const load: CaseLoad = { cases: [], errors: [] };
  let listing: string;
  let from = dir;
  try {
    from = definitionsAt(dir, at.sha);
    listing = git(
      from,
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
            join(from, owner, "evals", folder),
            null,
            folder === HOLDOUT_FOLDER
              ? `held-out cases live in <data>/${HOLDOUT_FOLDER}/<target>/, outside the repo; not loaded`
              : `is not a suite folder (expected ${SUITE_FOLDERS.join(", ")}); its cases are not loaded`,
          ),
        );
      }
      continue;
    }
    const file = join(from, path);
    try {
      addCase(
        file,
        git(from, "show", `${at.sha}:./${path}`),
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

// Repo paths, as git names them: below `agentbus/`, or at the root as before it.
/** `<owner>/evals/<folder>/<case>.md` of an agent or team, as `loadCases` reads it. */
const CASE_PATH =
  /^(?:agentbus\/)?(agents|teams)\/([^/]+)\/evals\/[^/]+\/[^/]+\.md$/;
/** `evals/rubrics/<name>.md`, as `loadRubrics` reads it. */
const RUBRIC_PATH = /^(?:agentbus\/)?evals\/rubrics\/[^/]+\.md$/;

/**
 * Why the case or rubric file `path` does not parse as it stands in commit `sha`
 * of the repo at `dir`; null when it does, or when it is neither.
 */
export function fileErrorAt(
  dir: string,
  sha: string,
  path: string,
): string | null {
  const [, owner, id] = CASE_PATH.exec(path) ?? [];
  if (!owner && !RUBRIC_PATH.test(path)) return null;
  try {
    const text = git(dir, "cat-file", "blob", `${sha}:${path}`);
    const split = splitFrontmatter(text, path);
    if (owner) {
      const target = owner === "teams" ? `${TEAM_PREFIX}${id}` : (id as string);
      parseCase(path, split, { target });
    } else {
      parseRubric(path, text, split);
    }
    return null;
  } catch (err) {
    return (err as Error).message;
  }
}

/** The gateway's `casesAt`: the repo at `dir` is the server's checkout. */
export const casesAtOf =
  (dir: string): EvalVersionGateway["casesAt"] =>
  (ref, target) => {
    const out = loadCasesAt(dir, ref, target);
    return "error" in out
      ? out
      : { cases: out.cases, sha: out.sha, tree: out.tree };
  };

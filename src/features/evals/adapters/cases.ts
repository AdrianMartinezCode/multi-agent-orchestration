// Reads eval case files from `agents/<id>/evals/<suite>/*.md` and
// `teams/<id>/evals/<suite>/*.md` of core and of each plugin (ADR 0162 §4, §9).
// A bad case is an error naming the file and the field; it never hides another.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { splitFrontmatter } from "../../../adapters/definitions/frontmatter.ts";
import { AgentConfigError } from "../../../core/domain/agent-config/errors.ts";
import {
  type EvalCase,
  HOLDOUT_FOLDER,
  parseCase,
  SUITES,
} from "../domain/case.ts";

/** Where definitions live: core's project root, or a plugin's `.agentbus/` folder with its name. */
export type CaseSource = { definitionsDir: string; plugin?: string };

export type CaseLoad = { cases: EvalCase[]; errors: AgentConfigError[] };

const SUITE_FOLDERS: readonly string[] = SUITES;

/** Folder names under `dir`, sorted; none when it is missing or unreadable. */
export const subfolders = (dir: string): string[] => {
  try {
    return readdirSync(dir, { withFileTypes: true })
      .filter((e) => e.isDirectory())
      .map((e) => e.name)
      .sort();
  } catch {
    return [];
  }
};

/** Every valid case of the sources, in a fixed order, and an error for each file or folder that is not. */
export function loadCases(sources: readonly CaseSource[]): CaseLoad {
  const load: CaseLoad = { cases: [], errors: [] };
  for (const source of sources) {
    for (const [owner, prefix] of [
      ["agents", ""],
      ["teams", "team:"],
    ] as const) {
      const ownerDir = join(source.definitionsDir, owner);
      for (const name of subfolders(ownerDir)) {
        const qualified = source.plugin ? `${source.plugin}.${name}` : name;
        loadOwner(join(ownerDir, name, "evals"), `${prefix}${qualified}`, load);
      }
    }
  }
  return load;
}

function loadOwner(evalsDir: string, target: string, load: CaseLoad): void {
  if (!existsSync(evalsDir)) return;
  for (const folder of subfolders(evalsDir)) {
    const dir = join(evalsDir, folder);
    if (folder === HOLDOUT_FOLDER) {
      load.errors.push(
        new AgentConfigError(
          dir,
          null,
          `held-out cases live in <data>/${HOLDOUT_FOLDER}/<target>/, outside the repo; not loaded`,
        ),
      );
      continue;
    }
    if (!SUITE_FOLDERS.includes(folder)) {
      load.errors.push(
        new AgentConfigError(
          dir,
          null,
          `is not a suite folder (expected ${SUITE_FOLDERS.join(", ")}); its cases are not loaded`,
        ),
      );
      continue;
    }
    loadCaseFiles(dir, { target, heldout: false }, load);
  }
}

/** Every `*.md` in `dir` as a case of `target`; a bad file is an error and hides no other. */
export function loadCaseFiles(
  dir: string,
  opts: { target: string; heldout: boolean },
  load: CaseLoad,
): void {
  let files: string[];
  try {
    files = readdirSync(dir)
      .filter((f) => f.endsWith(".md"))
      .sort();
  } catch (err) {
    load.errors.push(
      new AgentConfigError(
        dir,
        null,
        `cannot read cases folder: ${(err as Error).message}`,
      ),
    );
    return;
  }
  for (const f of files) {
    const file = join(dir, f);
    try {
      addCase(file, readFileSync(file, "utf8"), opts, load);
    } catch (err) {
      load.errors.push(
        err instanceof AgentConfigError
          ? err
          : new AgentConfigError(file, null, (err as Error).message),
      );
    }
  }
}

/** Parses the text of case file `file` into `load`; a bad file is an error in `load`. */
export function addCase(
  file: string,
  text: string,
  opts: { target: string; heldout: boolean },
  load: CaseLoad,
): void {
  try {
    load.cases.push(parseCase(file, splitFrontmatter(text, file), opts));
  } catch (err) {
    load.errors.push(
      err instanceof AgentConfigError
        ? err
        : new AgentConfigError(file, null, (err as Error).message),
    );
  }
}

// What the files of a skill may be: how many, how large, under which paths, and
// holding what.

import { secretIn } from "../../../../core/worktree/domain/model/push-scan.ts";
import {
  type CheckedFile,
  problemAt,
  type SkillProblem,
} from "./skill-check-problem.ts";

// 80 files keep a write under the 100 items of a DynamoDB transaction.
const MAX_FILES = 80;
const MAX_FILE_BYTES = 200 * 1024;
const MAX_TOTAL_BYTES = 1024 * 1024;

export function fileProblems(files: readonly CheckedFile[]): SkillProblem[] {
  const found: SkillProblem[] = [];
  if (files.length > MAX_FILES) {
    found.push(problemAt("skill", `The skill has over ${MAX_FILES} files.`));
  }
  const spellings = new Map<string, string>();
  const paths = new Set<string>();
  const folders = new Set(files.flatMap((file) => foldersOf(file.path)));
  let total = 0;
  for (const [index, { path, text }] of files.entries()) {
    // A path that holds a secret is not named.
    const shown = secretIn([path]) === null ? path : `file ${index + 1}`;
    const error = (problem: string) =>
      found.push(problemAt(shown, `${shown} ${problem}`));

    const bytes = new TextEncoder().encode(text).length;
    total += bytes;
    if (bytes > MAX_FILE_BYTES) error("is over 200 KB.");

    const wrong = pathProblem(path);
    if (wrong) error(wrong);
    if (paths.has(path)) error("is given twice.");
    else if (differsInCase(path, spellings)) {
      error("differs only in case from another path.");
    }
    paths.add(path);
    if (folders.has(path)) error("is both a file and a folder.");

    if (text.includes("\0")) error("holds a NUL byte: only text is kept.");
    if (/\p{Surrogate}/u.test(text)) error("is not valid UTF-8.");

    const secret = secretIn([text], [path]);
    if (secret) error(`holds ${secret}.`);
  }
  if (total > MAX_TOTAL_BYTES) {
    found.push(problemAt("skill", "The skill's files are over 1 MB together."));
  }
  return found;
}

/** Why a path could leave the skill's folder or hide in it, or null. */
function pathProblem(path: string): string | null {
  if (/[\\\p{Cc}]/u.test(path)) {
    return "has a backslash or a control character in its path.";
  }
  if (/^(?:\/|[A-Za-z]:)/.test(path)) return "is not a relative path.";
  const parts = path.split("/");
  if (parts.includes("")) return "has an empty part in its path.";
  if (parts.includes("..")) return "has `..` in its path.";
  if (parts.some((part) => part.startsWith("."))) {
    return "has a hidden part in its path.";
  }
  return null;
}

/** The folders a path is in: `a` and `a/b` for `a/b/c`. */
function foldersOf(path: string): string[] {
  const parts = path.split("/");
  return parts.slice(1).map((_, i) => parts.slice(0, i + 1).join("/"));
}

/**
 * Whether the path, or a folder in it, was already written in another case.
 * `spellings` keeps the first one of each.
 */
function differsInCase(path: string, spellings: Map<string, string>): boolean {
  const parts = path.split("/");
  return parts.some((_, i) => {
    const written = parts.slice(0, i + 1).join("/");
    const first = spellings.get(written.toLowerCase());
    if (first === undefined) spellings.set(written.toLowerCase(), written);
    return first !== undefined && first !== written;
  });
}

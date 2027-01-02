// The case changes of a proposed batch (ADR 0168 §4): which names a branch and
// its files may have, and what git must say of the branch before it is pinned.

/**
 * The designer's case changes: the branch that holds them and the files it
 * changed. `prepare` fills in `commit`, the head of the branch it checked.
 */
export type CaseChanges = { branch: string; files: string[]; commit?: string };

/** One path a branch changed, with git's modes: `000000` where the file is not there. */
export type BranchChange = { path: string; oldMode: string; newMode: string };

/** The branch's head and what it changed since origin/main, or why that cannot be read. */
export type BranchRead =
  | { commit: string; changes: BranchChange[] }
  | { error: string };

/** Whether a case file path points into the held-out cases, which no proposal names (ADR 0167). */
const heldOutPath = (file: string) =>
  file
    .split("/")
    .some((part) => part === "evals-holdout" || part === "holdout");

// The branch and file names end up in a task an agent lands unattended, so
// they can carry no space, newline or shell syntax. Without the `m` flag, `$`
// matches only at the very end, never before a trailing newline.
const CASE_BRANCH = /^agent\/[A-Za-z0-9_][A-Za-z0-9_@-]*$/;
const MAX_BRANCH = 120;
const SEGMENT = /^[A-Za-z0-9._][A-Za-z0-9._-]*$/;
const MAX_FILE = 200;
const EVAL_FOLDERS =
  /^agentbus\/((agents|teams)\/[^/]+\/evals|evals\/(fixtures|rubrics))\//;

/** Whether a case file is a plain path below an eval folder. */
const caseFilePath = (file: string) =>
  file.length <= MAX_FILE &&
  EVAL_FOLDERS.test(file) &&
  file
    .split("/")
    .every((part) => SEGMENT.test(part) && part !== "." && part !== "..");

/** Why the branch and file names of a call are refused, as they were sent: nothing is trimmed. */
export function caseNamesProblem(
  branch: string,
  files: readonly string[],
): string | null {
  if (branch.length > MAX_BRANCH || !CASE_BRANCH.test(branch)) {
    return `propose_change: branch ${JSON.stringify(branch)} must be 'agent/' and letters, digits, '_', '@' or '-', at most ${MAX_BRANCH} characters`;
  }
  const held = files.find(heldOutPath);
  if (held !== undefined) {
    return `propose_change: ${JSON.stringify(held)} is in a held-out folder; held-out cases are never proposed`;
  }
  const bad = files.find((f) => !caseFilePath(f));
  if (bad !== undefined) {
    return `propose_change: file ${JSON.stringify(bad)} must be below agentbus/agents/<id>/evals/, agentbus/teams/<id>/evals/, agentbus/evals/fixtures/ or agentbus/evals/rubrics/, with only letters, digits, '.', '_' and '-' in each part, at most ${MAX_FILE} characters`;
  }
  const twice = files.find((f, i) => files.indexOf(f) !== i);
  if (twice !== undefined) {
    return `propose_change: file '${twice}' is named twice`;
  }
  return null;
}

/** Git's modes of a symlink and of a submodule, and of a path that is not there. */
const LINK_MODES = ["120000", "160000"];
const NO_FILE = "000000";

const named = (paths: readonly string[]) =>
  paths.map((p) => JSON.stringify(p)).join(", ");

/** The refusal of a branch or of what is in it. */
export const caseRefusal = (why: string): string => `propose_change: ${why}`;

/**
 * What lands must be what was checked, and what the human approves when asked,
 * so the branch's commit is pinned: it must change exactly the listed files,
 * none a symlink or submodule, and each case or rubric file must parse as it
 * stands in that commit. With no approval this is the only guard before ops.
 * `held` is what git said of the branch. `toParse` are the files the commit
 * holds, in the order git gave them: the caller refuses the first that does
 * not parse.
 */
export function pinCaseChanges(
  { branch, files }: CaseChanges,
  held: BranchRead,
):
  | { caseChanges: CaseChanges & { commit: string }; toParse: string[] }
  | { error: string } {
  const refuse = (why: string) => ({ error: caseRefusal(why) });
  if ("error" in held) return refuse(held.error);
  const { commit, changes } = held;
  if (changes.length === 0) {
    return refuse(`branch '${branch}' changes nothing since origin/main`);
  }
  const links = changes.filter((c) =>
    [c.oldMode, c.newMode].some((mode) => LINK_MODES.includes(mode)),
  );
  if (links.length > 0) {
    return refuse(
      `branch '${branch}' changes a symlink or submodule: ${named(links.map((c) => c.path))}`,
    );
  }
  const changed = changes.map((c) => c.path);
  const unlisted = changed.filter((p) => !files.includes(p));
  const unchanged = files.filter((f) => !changed.includes(f));
  if (unlisted.length > 0 || unchanged.length > 0) {
    const wrong = [
      ...(unlisted.length > 0 ? [`not listed: ${named(unlisted)}`] : []),
      ...(unchanged.length > 0
        ? [`listed but not changed: ${named(unchanged)}`]
        : []),
    ].join("; ");
    return refuse(
      `'files' must be exactly what branch '${branch}' changes; ${wrong}`,
    );
  }
  return {
    caseChanges: { branch, files, commit },
    toParse: changes.filter((c) => c.newMode !== NO_FILE).map((c) => c.path),
  };
}

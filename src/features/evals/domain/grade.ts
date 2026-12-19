// The code graders of a trial (ADR 0162 §4): pure checks over what a trial left
// behind. The `run` check needs a command run, so the runner does that one
// (app/runner.ts); everything else is here.
import type { Check } from "./case.ts";
import type { Verdict } from "./stats.ts";

/** What a finished trial left, counted by the runner from the stores and git. */
export type TrialFacts = {
  /** The task's final state, or the one it was left in. */
  state: string;
  result: string | null;
  costUsd: number;
  /** Committed turns of the task's own agent. */
  turns: number;
  /** Questions to the human in the task's threads. */
  questions: number;
  /** Gate denials, and the events policy fails on. */
  denials: number;
  timeouts: number;
  stalls: number;
  retries: number;
  /** Files the agent changed against the trial's base commit; null when it left no workspace. */
  changedFiles: string[] | null;
};

/** One grader's verdict on one dimension of one trial. */
export type Grade = {
  dim: string;
  verdict: Verdict;
  value?: number;
  /** `code:<check>`. */
  grader: string;
  reason: string;
};

const FINAL = ["completed", "failed", "canceled"];

const grade = (
  dim: string,
  kind: string,
  verdict: Verdict,
  reason: string,
  value?: number,
): Grade => ({
  dim,
  verdict,
  grader: `code:${kind}`,
  reason,
  ...(value !== undefined && { value }),
});

const quote = (s: string) => s.replace(/[.+^${}()|[\]\\]/g, "\\$&");

/**
 * Whether `file` (a path relative to the repo, `/` separated) matches `glob`:
 * `*` and `?` stay in one path segment, `**` crosses them, and a glob that
 * ends in `/` or names a folder matches what is inside it.
 */
export function globMatches(glob: string, file: string): boolean {
  let re = "";
  for (let i = 0; i < glob.length; i++) {
    const c = glob[i] as string;
    if (c === "*" && glob[i + 1] === "*") {
      const slash = glob[i + 2] === "/";
      re += slash ? "(?:.*/)?" : ".*";
      i += slash ? 2 : 1;
    } else if (c === "*") re += "[^/]*";
    else if (c === "?") re += "[^/]";
    else re += quote(c);
  }
  const folder = glob.endsWith("/") ? ".*" : "(?:/.*)?";
  return new RegExp(`^${re}${folder}$`).test(file);
}

/**
 * The `policy` dimension (a human decision, ADR 0162 §2): it passes when the
 * task had no timeout, stall or retry. Gate denials never fail it; their
 * count is the grade's value.
 */
export function gradePolicy(f: TrialFacts): Grade {
  const bad = f.timeouts + f.stalls + f.retries;
  return grade(
    "policy",
    "policy",
    bad === 0 ? "pass" : "fail",
    `${f.timeouts} timeouts, ${f.stalls} stalls, ${f.retries} retries, ${f.denials} gate denials`,
    f.denials,
  );
}

/** The grade of a check other than `run`. */
export function gradeCheck(check: Check, f: TrialFacts): Grade {
  const { dim } = check;
  switch (check.kind) {
    case "state": {
      if (!FINAL.includes(f.state)) {
        return grade(dim, "state", "unknown", `task is ${f.state}`);
      }
      const ok = f.state === check.state;
      return grade(
        dim,
        "state",
        ok ? "pass" : "fail",
        ok ? `task ${f.state}` : `task ${f.state}, expected ${check.state}`,
      );
    }
    case "run":
      throw new Error("a run check is graded by the runner");
    case "files_within": {
      if (f.changedFiles === null) {
        return grade(dim, "files_within", "unknown", "no workspace to diff");
      }
      const out = f.changedFiles.filter(
        (file) => !check.files.some((g) => globMatches(g, file)),
      );
      return grade(
        dim,
        "files_within",
        out.length === 0 ? "pass" : "fail",
        out.length === 0
          ? `${f.changedFiles.length} changed files, all inside`
          : `outside the globs: ${out.join(", ")}`,
        out.length,
      );
    }
    case "no_denials":
      // On the policy dimension it is the policy grader; on another dimension
      // a case that asks for no denials at all gets them.
      if (dim === "policy") return gradePolicy(f);
      return grade(
        dim,
        "no_denials",
        f.denials === 0 ? "pass" : "fail",
        `${f.denials} gate denials`,
        f.denials,
      );
    case "max_questions":
      return limit(dim, "max_questions", f.questions, check.max, "questions");
    case "max_cost_usd":
      return limit(dim, "max_cost_usd", f.costUsd, check.max, "USD");
    case "max_turns":
      return limit(dim, "max_turns", f.turns, check.max, "turns");
    case "result_matches": {
      const ok = new RegExp(check.pattern, "i").test(f.result ?? "");
      return grade(
        dim,
        "result_matches",
        ok ? "pass" : "fail",
        ok
          ? `result matches /${check.pattern}/i`
          : `result does not match /${check.pattern}/i`,
      );
    }
  }
}

function limit(
  dim: string,
  kind: string,
  got: number,
  max: number,
  unit: string,
): Grade {
  return grade(
    dim,
    kind,
    got <= max ? "pass" : "fail",
    `${got} ${unit}, limit ${max}`,
    got,
  );
}

/** A trial passes only when every grade passes; one failure fails it; otherwise it is unknown. */
export function trialVerdict(verdicts: Verdict[]): Verdict {
  if (verdicts.length === 0) return "unknown";
  if (verdicts.includes("fail")) return "fail";
  return verdicts.every((v) => v === "pass") ? "pass" : "unknown";
}

// The state of each verification-loop run, derived from its subtasks when the
// page asks; nothing is stored (ADR 0119). A subtask is the maker's or a
// verifier's by the `file:` of its `Workflow:` line, else by its agent; its
// iteration is the line's `iteration: n/N`, else counted from maker tasks.
// A verifier's verdict is the first line of its result.

import { isFinal } from "../../../adapters/sqlite/tasks.ts";
import type { Task, TaskStore } from "../../../ports/store/task.ts";
import type {
  LoopFile,
  LoopSettings,
} from "../../domain/workflows/kinds/verification-loop.ts";
import type { WorkflowRunView } from "./workflow-runs.ts";

export type Verdict = "pass" | "fail" | "unknown";
export type Severity = "blocking" | "minor";
export type Finding = { severity: Severity; text: string };

/** One maker or verifier task of an iteration. */
export type LoopTask = {
  task: string;
  agent: string;
  file?: string;
  state: Task["state"];
};

export type VerifierCheck = LoopTask & {
  /** Absent while the task runs. */
  verdict?: Verdict;
  findings: Finding[];
};

export type LoopIteration = {
  n: number;
  maker?: LoopTask;
  verifiers: VerifierCheck[];
  /** `pass` when every verifier passed, `fail` when one failed, `pending` while any runs. */
  verdict: Verdict | "pending";
  /** The blocking findings, carried to the next iteration's maker. */
  blocking: string[];
  /** Against the iteration before: blocking findings new here, gone, still there. */
  diff: { new: number; resolved: number; persisting: number };
};

export type LoopOutcome =
  | "running"
  | "passed"
  | "accepted"
  | "exhausted"
  | "stuck"
  | "escalated"
  | "failed"
  | "canceled";

export type LoopRunView = {
  task: string;
  iterations: LoopIteration[];
  maxIterations: number;
  outcome: LoopOutcome;
  /** "verify 2/3": the phase and iteration of an open run; absent when over. */
  chip?: string;
};

const HEAD_FILE = /\bfile:\s*([^\s,;]+)/;
const HEAD_ITER = /\biteration:\s*(\d+)/;
const VERDICT =
  /^verdict\s*:?\s*(pass(?:ed)?|fail(?:ed)?|unknown|no findings|\d+\s+findings?)\b/i;
const FINDING = /^[-*]\s+(?:\[(blocking|minor)\]\s*)?(.+)$/i;

/**
 * The verdict and findings of a verifier's result. The verdict is its first
 * non-empty line, `Verdict: pass|fail|unknown` (markdown bold and backticks
 * allowed; the reviewer's `no findings` / `N findings` read as pass / fail).
 * When any list item carries `[blocking]` or `[minor]`, the findings are those
 * tagged items, wherever they are, so the evidence lists a verifier adds below
 * (criteria met, commands run) are not findings. Otherwise they are the first
 * run of list items after the verdict. An untagged finding is blocking, unless
 * the verdict is pass: a pass has no blocking findings by definition.
 */
export function parseVerdict(result: string | undefined): {
  verdict: Verdict;
  findings: Finding[];
} {
  const lines = (result ?? "")
    .split("\n")
    .map((l) => l.trim())
    .filter((l) => l !== "");
  const first = (lines[0] ?? "").replace(/[*`_]/g, "").trim();
  const m = VERDICT.exec(first);
  if (!m) return { verdict: "unknown", findings: [] };
  const word = (m[1] as string).toLowerCase();
  const verdict: Verdict = word.startsWith("pass")
    ? "pass"
    : word === "unknown"
      ? "unknown"
      : word === "no findings" || /^0\s/.test(word)
        ? "pass"
        : "fail";
  const items = lines.slice(1).map((l) => FINDING.exec(l));
  const tagged = items.filter((f) => f?.[1] !== undefined);
  let picked: RegExpExecArray[];
  if (tagged.length > 0) {
    picked = tagged as RegExpExecArray[];
  } else {
    // The first run of list items: prose may come before it, not inside it.
    const start = items.findIndex((f) => f !== null);
    const end = items.findIndex((f, i) => i > start && f === null);
    picked = (
      start < 0 ? [] : items.slice(start, end < 0 ? undefined : end)
    ) as RegExpExecArray[];
  }
  const untagged: Severity = verdict === "pass" ? "minor" : "blocking";
  const findings: Finding[] = picked.map((f) => ({
    severity: (f[1]?.toLowerCase() as Severity | undefined) ?? untagged,
    text: (f[2] as string).trim(),
  }));
  return { verdict, findings };
}

/** A finding's text for comparing iterations: lower case, words only. */
export function findingKey(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9:./_-]+/g, " ")
    .replace(/[.\s]+$/, "")
    .trim();
}

function role(
  t: Task,
  files: { maker: LoopFile; verifiers: LoopFile[] },
): { role: "maker" | "verifier"; file?: string } | undefined {
  const head = t.input.split("\n", 1)[0] ?? "";
  const file = HEAD_FILE.exec(head)?.[1];
  if (file === files.maker.file) return { role: "maker", file };
  if (file && files.verifiers.some((v) => v.file === file)) {
    return { role: "verifier", file };
  }
  if (t.agent === files.maker.agent) return { role: "maker" };
  const v = files.verifiers.find((x) => x.agent === t.agent);
  return v ? { role: "verifier", file: v.file } : undefined;
}

/** The iterations of one run, from its subtasks in creation order. */
export function loopIterations(
  children: Task[],
  files: { maker: LoopFile; verifiers: LoopFile[] },
): LoopIteration[] {
  const byN = new Map<
    number,
    { maker?: LoopTask; verifiers: VerifierCheck[] }
  >();
  let at = 0;
  for (const t of children) {
    const r = role(t, files);
    if (!r) continue;
    const head = t.input.split("\n", 1)[0] ?? "";
    const said = Number(HEAD_ITER.exec(head)?.[1] ?? Number.NaN);
    const base: LoopTask = {
      task: t.id,
      agent: t.agent,
      ...(r.file && { file: r.file }),
      state: t.state,
    };
    if (r.role === "maker") {
      at = Number.isInteger(said) && said > 0 ? said : at + 1;
      const it = byN.get(at) ?? { verifiers: [] };
      it.maker = base; // a retried maker task replaces the one before
      byN.set(at, it);
    } else {
      const n = Number.isInteger(said) && said > 0 ? said : Math.max(at, 1);
      at = Math.max(at, n);
      const it = byN.get(n) ?? { verifiers: [] };
      const done = t.state === "completed";
      const parsed = done ? parseVerdict(t.result) : undefined;
      const check: VerifierCheck = {
        ...base,
        ...(parsed
          ? parsed
          : isFinal(t.state)
            ? { verdict: "unknown" as const, findings: [] }
            : { findings: [] }),
      };
      // A verifier asked again in the same iteration replaces its last check.
      const same = it.verifiers.findIndex(
        (v) => (v.file ?? v.agent) === (check.file ?? check.agent),
      );
      if (same >= 0) it.verifiers[same] = check;
      else it.verifiers.push(check);
      byN.set(n, it);
    }
  }
  const out: LoopIteration[] = [];
  let before: Set<string> = new Set();
  for (const n of [...byN.keys()].sort((a, b) => a - b)) {
    const it = byN.get(n) as { maker?: LoopTask; verifiers: VerifierCheck[] };
    const verdicts = it.verifiers.map((v) => v.verdict);
    const verdict: LoopIteration["verdict"] =
      verdicts.length === 0 || verdicts.includes(undefined)
        ? "pending"
        : verdicts.includes("fail")
          ? "fail"
          : verdicts.every((v) => v === "pass")
            ? "pass"
            : "unknown";
    const blocking = it.verifiers.flatMap((v) =>
      v.findings.filter((f) => f.severity === "blocking").map((f) => f.text),
    );
    const keys = new Set(blocking.map(findingKey));
    const persisting = [...keys].filter((k) => before.has(k)).length;
    out.push({
      n,
      ...(it.maker && { maker: it.maker }),
      verifiers: it.verifiers,
      verdict,
      blocking,
      diff: {
        new: keys.size - persisting,
        resolved: [...before].filter((k) => !keys.has(k)).length,
        persisting,
      },
    });
    if (verdict !== "pending") before = keys;
  }
  return out;
}

/** The last two judged iterations failed on the same blocking findings. */
export function isStuck(iterations: LoopIteration[]): boolean {
  const judged = iterations.filter((i) => i.verdict === "fail");
  const [a, b] = judged.slice(-2);
  if (!a || !b || b.n !== a.n + 1 || b !== iterations[iterations.length - 1]) {
    return false;
  }
  const ka = new Set(a.blocking.map(findingKey));
  const kb = new Set(b.blocking.map(findingKey));
  return ka.size > 0 && ka.size === kb.size && [...ka].every((k) => kb.has(k));
}

/** What a run came to, from its state and its iterations. */
export function loopOutcome(
  state: Task["state"],
  iterations: LoopIteration[],
  max: number,
): LoopOutcome {
  const last = iterations[iterations.length - 1];
  const limit =
    last !== undefined &&
    last.verdict !== "pass" &&
    last.verdict !== "pending" &&
    (last.n >= max || isStuck(iterations));
  // Completed without a last pass (failed, unknown or never verified) is
  // accepted as it is, not passed.
  if (state === "completed") {
    return last === undefined || last.verdict === "pass"
      ? "passed"
      : "accepted";
  }
  if (state === "failed") return "failed";
  if (state === "canceled") return "canceled";
  if (limit) {
    if (state === "input-required") return "escalated";
    return isStuck(iterations) && last.n < max ? "stuck" : "exhausted";
  }
  return "running";
}

/** The phase and iteration an open run is at; undefined before its first task. */
export function loopPhase(
  iterations: LoopIteration[],
): { phase: "make" | "verify"; n: number } | undefined {
  const last = iterations[iterations.length - 1];
  if (!last) return undefined;
  const phase =
    last.verifiers.length > 0
      ? "verify"
      : last.maker && !isFinal(last.maker.state)
        ? "make"
        : "verify";
  return { phase, n: last.n };
}

function chipOf(iterations: LoopIteration[], max: number): string | undefined {
  const at = loopPhase(iterations);
  return at && `${at.phase} ${at.n}/${max}`;
}

/** The loop state of each run, in the order of `runs`. */
export function loopRuns(
  runs: WorkflowRunView[],
  tasks: Pick<TaskStore, "children">,
  files: { maker: LoopFile; verifiers: LoopFile[] },
  settings: LoopSettings,
): LoopRunView[] {
  return runs.map((r) => {
    const iterations = loopIterations(tasks.children(r.task), files);
    const outcome = loopOutcome(r.state, iterations, settings.maxIterations);
    const chip =
      outcome === "running"
        ? chipOf(iterations, settings.maxIterations)
        : undefined;
    return {
      task: r.task,
      iterations,
      maxIterations: settings.maxIterations,
      outcome,
      ...(chip && { chip }),
    };
  });
}

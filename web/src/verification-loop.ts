// The words of the verification-loop panel (ADR 0119); the server derives the
// loop state, this only says it.
import type {
  LoopIteration,
  LoopOutcome,
  Verdict,
  VerificationLoopView,
} from "./wire-verification-loop.ts";

export type Tone = "ok" | "warn" | "bad" | "accent" | "muted";

/** What a run came to, in words, with its tone. */
export function outcomeWords(o: LoopOutcome): { label: string; tone: Tone } {
  switch (o) {
    case "passed":
      return { label: "passed", tone: "ok" };
    case "accepted":
      return { label: "accepted with findings", tone: "warn" };
    case "exhausted":
      return { label: "out of iterations", tone: "warn" };
    case "stuck":
      return { label: "no progress", tone: "warn" };
    case "escalated":
      return { label: "asking you", tone: "warn" };
    case "failed":
      return { label: "failed", tone: "bad" };
    case "canceled":
      return { label: "canceled", tone: "muted" };
    default:
      return { label: "running", tone: "accent" };
  }
}

/** A verifier's verdict chip: absent verdict means it is still checking. */
export function verdictWords(v: Verdict | "pending" | undefined): {
  label: string;
  tone: Tone;
} {
  if (v === "pass") return { label: "pass", tone: "ok" };
  if (v === "fail") return { label: "fail", tone: "bad" };
  if (v === "unknown") return { label: "unknown", tone: "warn" };
  return { label: "checking", tone: "accent" };
}

/** "2 blocking · 1 new · 1 fixed · 1 still there", or "no blocking findings". */
export function diffLine(it: LoopIteration, first: boolean): string {
  const parts: string[] = [];
  const n = it.blocking.length;
  parts.push(n === 0 ? "no blocking findings" : `${n} blocking`);
  if (!first) {
    if (it.diff.new > 0) parts.push(`${it.diff.new} new`);
    if (it.diff.resolved > 0) parts.push(`${it.diff.resolved} fixed`);
    if (it.diff.persisting > 0) {
      parts.push(`${it.diff.persisting} still there`);
    }
  }
  return parts.join(" · ");
}

/** What happens when the loop runs out, from `on_exhausted`. */
export function exhaustedWords(
  on: VerificationLoopView["settings"]["onExhausted"],
): string {
  if (on === "fail") return "the run fails with the open findings";
  if (on === "accept-with-findings") {
    return "the run goes on, open findings first in its report";
  }
  return "the lead asks you: accept, one more iteration, or stop";
}

/** The kind view, when it has the shape this panel draws. */
export function asLoopView(v: unknown): VerificationLoopView | undefined {
  if (typeof v !== "object" || v === null) return undefined;
  const o = v as Partial<VerificationLoopView>;
  return o.settings &&
    o.maker &&
    Array.isArray(o.verifiers) &&
    Array.isArray(o.runs)
    ? (o as VerificationLoopView)
    : undefined;
}

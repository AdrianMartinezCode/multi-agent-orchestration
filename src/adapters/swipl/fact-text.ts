// A fact as Prolog `writeq` text, so it pastes into swipl (the page shows the
// facts a decision ran with).
import type { Fact, PlValue } from "../../core/domain/gate.ts";

const PLAIN_ATOM = /^[a-z][A-Za-z0-9_]*$/;

const atomText = (s: string): string =>
  PLAIN_ATOM.test(s) || s === "[]"
    ? s
    : `'${s
        .replace(/\\/g, "\\\\")
        .replace(/'/g, "\\'")
        .replace(/\n/g, "\\n")
        .replace(/\t/g, "\\t")}'`;

const valueText = (v: PlValue): string =>
  typeof v === "string"
    ? atomText(v)
    : typeof v === "number"
      ? String(v)
      : `[${v.map(valueText).join(",")}]`;

/** `bash_prefix(builder,'git push')`, or `tainted` for a fact with no arguments. */
export function factText(f: Fact): string {
  return f.args.length === 0
    ? atomText(f.name)
    : `${atomText(f.name)}(${f.args.map(valueText).join(",")})`;
}

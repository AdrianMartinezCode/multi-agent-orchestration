// Plain words for why the gate asked, kept next to the rules it names (ADR 0108).
const WORDS: Record<string, string> = {
  risky_in_tainted_thread:
    "This thread read untrusted web content, so pushes need your OK.",
};

/** The sentence for a gate rule (`name/arity`), or its bare name. */
export function ruleWords(rule: string): string {
  const name = rule.replace(/\/\d+$/, "");
  return WORDS[name] ?? name;
}

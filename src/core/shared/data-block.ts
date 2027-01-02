// How the words of agents and people enter a text of the engine: every line of
// them starts with `> `, so that nothing in them can end their block or pass for
// a line of the engine.

/** The most of one value that a message shows. */
export type Cut = { readonly chars: number; readonly lines: number };

/** Everything that some reader takes for the end of a line. */
const BREAKS = /\r\n|[\n\r\u2028\u2029\u0085\v\f]/;

/** The lines of a text, by every kind of line break. */
export function linesOf(text: string): string[] {
  return text.split(BREAKS);
}

/** A name from a graph or the core, which must stay on its line. */
export function oneLine(text: string, max = 100): string {
  const line = linesOf(text).join(" ");
  return line.length > max ? `${line.slice(0, max)}…` : line;
}

/**
 * A value as a quoted block; `cut` shortens it and says so, with `whole`, the
 * call that gives all of it, when there is one.
 */
export function quoted(value: unknown, cut?: Cut, whole?: string): string {
  const text =
    typeof value === "string" ? value : JSON.stringify(value, null, 2);
  const kept = cut ? text.slice(0, cut.chars) : text;
  const all = kept.split(BREAKS);
  const lines = cut ? all.slice(0, cut.lines) : all;
  const block = lines.map((line) => (line === "" ? ">" : `> ${line}`));
  if (kept.length < text.length || lines.length < all.length) {
    block.push(`(Shortened here.${whole ? ` Whole: ${whole}.` : ""})`);
  }
  return block.join("\n");
}

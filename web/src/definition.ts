// How the agent details drawer prints an agent's definition (ADR 0103).

const isObject = (v: unknown): v is Record<string, unknown> =>
  typeof v === "object" && v !== null && !Array.isArray(v);

/** An option value: lists joined, objects as JSON. */
const optionText = (v: unknown): string =>
  Array.isArray(v)
    ? v.map(optionText).join(", ")
    : isObject(v)
      ? JSON.stringify(v)
      : String(v);

/** One list item: a named thing (subagent, skill, capability) by its name, with options if any. */
function itemText(v: unknown): string {
  if (!isObject(v)) return String(v);
  if (typeof v.name !== "string") return JSON.stringify(v);
  // Unset or empty options (defaults such as `origins: []`) say nothing.
  const opts = isObject(v.options)
    ? Object.entries(v.options).filter(
        ([, o]) =>
          o !== null &&
          o !== undefined &&
          o !== "" &&
          !(Array.isArray(o) && o.length === 0),
      )
    : [];
  if (opts.length === 0) return v.name;
  return `${v.name} (${opts.map(([k, o]) => `${k}: ${optionText(o)}`).join(", ")})`;
}

/** A frontmatter value as table text; never "[object Object]". */
export function cellText(v: unknown): string {
  if (Array.isArray(v)) return v.map(itemText).join(", ") || "—";
  if (isObject(v)) return JSON.stringify(v);
  return String(v);
}

/** Drops HTML comments, such as the `<!-- msg:… -->` tag on a memory note. */
export const hideMarkers = (text: string): string =>
  text.replace(/[ \t]*<!--[\s\S]*?-->/g, "");

/** A soul without its `# Soul: <name>` title, which the drawer's own heading replaces. */
export const soulBody = (soul: string): string =>
  soul.replace(/^\s*# Soul:[^\n]*\n?/, "").trim();

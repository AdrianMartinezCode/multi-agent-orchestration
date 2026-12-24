// What a judge reads of a tool call's arguments. They are stored raw and the
// judge may run on an outside provider, so file contents become their size and
// secrets are redacted here, before any cap can cut a secret in two.

const REDACTED = "[redacted]";
const CONTENT_FIELDS = new Set([
  "content",
  "old_string",
  "new_string",
  "edits",
  "new_source",
]);

// The plural is a count, as in `max_tokens`.
const SECRET_NAME =
  /token(?!s|iz)|secret|passw(?:or)?d|api[-_ ]?key|authorization/i;

const BEARER = /\b(bearer\s+)[\w.~+/=-]{6,}/gi;
// `sk-` also ends words like "task-", so it must start one, or follow the `\n`
// a term writes for a newline.
const PREFIXED_KEY =
  /(?:(?:(?<![A-Za-z0-9])|(?<=\\[nrt]))sk-|gh[opusr]_|github_pat_|gsk_|AKIA|xox[a-z]-)[\w-]{8,}/g;
const URL_CREDENTIALS =
  /(?<![a-z0-9+.-])([a-z][a-z0-9+.-]*:\/\/)[^\s/?#'"]+@/gi;
// `NAME=value`, `Name: value` and `"name": "value"`, for secret names only.
const SECRET_PAIR = new RegExp(
  [
    // a whole word that holds a secret name
    String.raw`(?<![\w-])(?=[\w-]*?(?:${SECRET_NAME.source}))`,
    // kept: the name, the separator and an auth scheme
    String.raw`([\w-]+(?:\\?["'])?\s*(?:==?|:)\s*(?:(?:bearer|basic|token|digest|apikey)\s+)?)`,
    // the value: quoted, else up to a space (also after a quote left open)
    String.raw`(?:"(?:\\.|[^"\\\n])*"|\\"[^"\n]*"|\\?'[^'\n]*'|\\?["']?[^\s"'&]+)`,
  ].join(""),
  "gi",
);

const scrub = (text: string): string =>
  text
    .replace(BEARER, `$1${REDACTED}`)
    .replace(PREFIXED_KEY, REDACTED)
    .replace(URL_CREDENTIALS, `$1${REDACTED}@`)
    .replace(SECRET_PAIR, `$1${REDACTED}`);

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null && !Array.isArray(value);

/** `value` without secrets; with `isContent`, every string as its size. */
function clean(value: unknown, isContent: boolean): unknown {
  if (typeof value === "string") {
    return isContent ? `${value.length} chars` : scrub(value);
  }
  if (Array.isArray(value)) return value.map((v) => clean(v, isContent));
  if (!isObject(value)) return value;
  return Object.fromEntries(
    Object.entries(value).map(([key, v]) => [
      key,
      SECRET_NAME.test(key)
        ? REDACTED
        : clean(v, isContent || CONTENT_FIELDS.has(key)),
    ]),
  );
}

function parseObject(json: string): Record<string, unknown> | null {
  try {
    const value: unknown = JSON.parse(json);
    return isObject(value) ? value : null;
  } catch {
    return null;
  }
}

/** A step's arguments from `audit.args_json`, else from its `action_term`. */
export function stepArgs(argsJson: string | null, term: string | null): string {
  const input = parseObject(argsJson ?? "");
  if (input === null || Object.keys(input).length === 0) {
    return scrub(term ?? "");
  }
  return JSON.stringify(clean(input, false));
}

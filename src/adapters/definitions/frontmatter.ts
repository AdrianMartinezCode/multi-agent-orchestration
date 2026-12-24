import { parse } from "yaml";
import { AgentConfigError } from "../../core/domain/agent-config/errors.ts";

/** More distinct frontmatter blocks than a server reads; past it the oldest go. */
const MAX_PARSED = 2000;

/**
 * Parsed frontmatter by its text (ADR 0179). Loading every agent reads the same
 * team and workflow files once per agent; the files are still read each time, so
 * an edit is a new text and there is nothing to invalidate.
 */
const parsed = new Map<string, unknown>();

/** `parse(text)`, once per text; each caller gets its own copy. A bad text throws each time. */
function parseOnce(text: string): unknown {
  let data = parsed.get(text);
  if (data === undefined) {
    data = parse(text) ?? {};
    for (const oldest of parsed.keys()) {
      if (parsed.size < MAX_PARSED) break;
      parsed.delete(oldest);
    }
    parsed.set(text, data);
  }
  return structuredClone(data);
}

/** Splits `---\n<yaml>\n---\n<body>` into its parts. */
export function splitFrontmatter(
  text: string,
  file: string,
): { data: unknown; body: string } {
  const lines = text.split(/\r?\n/);
  if (lines[0]?.trim() !== "---") {
    throw new AgentConfigError(
      file,
      null,
      "must start with a --- frontmatter block",
    );
  }
  const end = lines.findIndex((line, i) => i > 0 && line.trim() === "---");
  if (end === -1) {
    throw new AgentConfigError(
      file,
      null,
      "frontmatter block is not closed with ---",
    );
  }
  let data: unknown;
  try {
    data = parseOnce(lines.slice(1, end).join("\n"));
  } catch (err) {
    throw new AgentConfigError(
      file,
      null,
      `invalid YAML: ${(err as Error).message}`,
    );
  }
  return {
    data,
    body: lines
      .slice(end + 1)
      .join("\n")
      .trim(),
  };
}

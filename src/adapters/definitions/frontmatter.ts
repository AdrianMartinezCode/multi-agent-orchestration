import { parse } from "yaml";
import { AgentConfigError } from "../../core/domain/agent-config/errors.ts";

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
    data = parse(lines.slice(1, end).join("\n")) ?? {};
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

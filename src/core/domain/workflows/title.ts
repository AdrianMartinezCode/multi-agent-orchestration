// What a workflow task asked for, read from its input. No imports: the store
// and the workflow runs both use it.
const HEAD = /^Workflow: (\S+)/;

/** The workflow a task's input names: `Workflow: dev-change, file: spec.md` gives `dev-change`. */
export function runWorkflowName(input: string): string | undefined {
  const name = HEAD.exec(input)?.[1]?.replace(/[,;:.]+$/, "");
  return name ? name : undefined;
}

/**
 * What a run asked for: its input without the `Workflow:` line's header and
 * `Workspace:` lines, and its first line without a markdown heading's `#`s.
 * The workflow's name when nothing else is there.
 */
export function workflowRequest(input: string): string {
  const [head = "", ...rest] = input.split("\n");
  const first = head
    .replace(HEAD, "")
    .replace(/^[\s,;]*(file:\s*\S+)?[\s,;]*/, "");
  const line = [first, ...rest]
    .map((l) => l.trim())
    .find((l) => l !== "" && !l.startsWith("Workspace:"))
    ?.replace(/^#+\s+/, "");
  return line || runWorkflowName(input) || "";
}

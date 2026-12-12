// The router of a workflow, built from frontmatter on every call and never
// stored (ADR 0108), the prompt block listing an agent's workflows, and the
// checks on reading one file (the reading is in adapters/definitions/workflows.ts).
import { isAbsolute } from "node:path";
import type { WorkflowDef } from "../types.ts";
import { kindDef } from "./kinds/index.ts";
import type { Workflow, WorkflowFile } from "./workflow.ts";

export const MAX_FILE_BYTES = 64 * 1024;

/** Missing `order` last, then by file name. */
export const byOrder = (a: WorkflowFile, b: WorkflowFile) =>
  (a.order ?? Number.POSITIVE_INFINITY) -
    (b.order ?? Number.POSITIVE_INFINITY) ||
  (a.name < b.name ? -1 : a.name > b.name ? 1 : 0);

function fileLine(f: WorkflowFile): string {
  const parts = [f.description.replace(/\.$/, "")];
  if (f.agent) parts.push(`Agent: ${f.agent}`);
  if (f.gate) parts.push("Gate: human");
  if (f.next && f.next.length > 0) parts.push(`Next: ${f.next.join(", ")}`);
  return `- ${f.path} — ${parts.join(". ")}.`;
}

/** The one-level router of `wf`, reached by `address` (`dev-change/hotfix`). */
export function renderRouter(wf: Workflow, address: string): string {
  const out = [`# Workflow ${wf.name}`];
  if (wf.kind !== "sequence") out.push("", `Kind: ${wf.kind}.`);
  if (wf.body) out.push("", wf.body);
  const groups = [...new Set(wf.files.map((f) => f.group))].sort((a, b) =>
    a === "" ? -1 : b === "" ? 1 : a < b ? -1 : a > b ? 1 : 0,
  );
  for (const group of groups) {
    const files = wf.files.filter((f) => f.group === group).sort(byOrder);
    out.push(
      "",
      `## ${group === "" ? "Files" : group}`,
      ...files.map(fileLine),
    );
  }
  if (wf.subs.length > 0) {
    out.push("", "## Sub-workflows");
    for (const s of [...wf.subs].sort((a, b) => (a.name < b.name ? -1 : 1))) {
      out.push(
        `- ${s.name} — ${s.description.replace(/\.$/, "")}. Read with read_workflow("${address}/${s.name}").`,
      );
    }
  }
  const note = kindDef(wf.kind).routerNote?.(wf);
  if (note) out.push("", note);
  out.push("", `Read a file with read_workflow("${address}", "<path>").`);
  return out.join("\n");
}

/** The `## Workflows` block for an agent's system message; empty without any in the prompt. */
export function workflowBlock(defs: WorkflowDef[]): string | undefined {
  const listed = defs.filter((d) => d.inPrompt);
  if (listed.length === 0) return undefined;
  return [
    "## Workflows",
    ...listed.map((d) => `- \`${d.name}\`: ${d.description}`),
    "Read a workflow's router with read_workflow(name) before you start it, then read only the file you need.",
  ].join("\n");
}

/**
 * The entry of `wf` that `file` names (not of a sub-workflow). Throws on a path
 * that is absolute, goes up, is not `.md` or is not one of the workflow's
 * files, before anything is read.
 */
export function workflowFileEntry(wf: Workflow, file: string): WorkflowFile {
  const parts = file.split(/[\\/]/);
  if (
    isAbsolute(file) ||
    file.startsWith("/") ||
    parts.includes("..") ||
    !file.endsWith(".md")
  ) {
    throw new Error(
      `'${file}' is not a file of workflow ${wf.name}: use a relative .md path from its router`,
    );
  }
  const entry = wf.files.find((f) => f.path === parts.join("/"));
  if (!entry) {
    throw new Error(`workflow ${wf.name} has no file '${file}'`);
  }
  return entry;
}

/** The body as the model reads it: cut at `MAX_FILE_BYTES`. */
export function cutFileBody(body: string): string {
  if (Buffer.byteLength(body) <= MAX_FILE_BYTES) return body;
  return `${Buffer.from(body).subarray(0, MAX_FILE_BYTES).toString("utf8")}\n\n[cut: the file is longer than ${MAX_FILE_BYTES / 1024} KB]`;
}

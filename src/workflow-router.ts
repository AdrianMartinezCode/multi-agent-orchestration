// The router of a workflow, built from frontmatter on every call and never
// stored (ADR 0108), the prompt block listing an agent's workflows, and the
// reading of one file.
import { readFileSync } from "node:fs";
import { isAbsolute, join } from "node:path";
import type { WorkflowDef } from "./core/domain/types.ts";
import { kindDef } from "./core/domain/workflows/kinds/index.ts";
import { splitFrontmatter } from "./frontmatter.ts";
import type { Workflow, WorkflowFile } from "./workflow-load.ts";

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
 * The body, without frontmatter, of one file of `wf` (not of a sub-workflow).
 * Throws on a path that is absolute, goes up, is not `.md` or is not one of the
 * workflow's files, before reading anything.
 */
export function readWorkflowFile(wf: Workflow, file: string): string {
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
  const path = join(wf.dir, entry.path);
  const { body } = splitFrontmatter(readFileSync(path, "utf8"), path);
  if (Buffer.byteLength(body) <= MAX_FILE_BYTES) return body;
  return `${Buffer.from(body).subarray(0, MAX_FILE_BYTES).toString("utf8")}\n\n[cut: the file is longer than ${MAX_FILE_BYTES / 1024} KB]`;
}

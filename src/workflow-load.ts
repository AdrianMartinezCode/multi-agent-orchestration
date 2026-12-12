// Workflows: a folder holding `WORKFLOW.md`, any other `.md` below it a file of
// that workflow, a subfolder with its own `WORKFLOW.md` a sub-workflow (ADR 0108).
// Read fresh on every call; every problem is an AgentConfigError naming file and field.
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { basename, join } from "node:path";
import { AgentConfigError, splitFrontmatter } from "./frontmatter.ts";
import {
  DEFAULT_KIND,
  isWorkflowKind,
  kindDef,
  WORKFLOW_KINDS,
  type WorkflowKind,
} from "./core/domain/workflows/kinds/index.ts";

export const MAX_DEPTH = 3;
const NAME = /^[a-z0-9-]+$/;
const DESCRIPTION_MAX = 300;
const ROOT_KEYS = ["name", "description", "kind"];
const FILE_KEYS = ["name", "description", "agent", "gate", "next", "order"];

/** One `.md` file of a workflow, its frontmatter only; the body is read on demand. */
export type WorkflowFile = {
  name: string;
  /** Relative to the workflow folder, with `/`: `spec.md`, `protocols/retry.md`. */
  path: string;
  /** The folder path below the workflow folder; "" for files at its root. */
  group: string;
  description: string;
  agent?: string;
  gate?: "human";
  next?: string[];
  order?: number;
  /** The keys its workflow's kind adds (ADR 0122), as written; `{}` when none. */
  extra: Record<string, unknown>;
};

export type Workflow = {
  name: string;
  description: string;
  /** `kind:` of `WORKFLOW.md`, `sequence` when absent (ADR 0122). */
  kind: WorkflowKind;
  /** The root keys the kind adds, as written; `{}` when none. */
  settings: Record<string, unknown>;
  /** `WORKFLOW.md` body: how to use the workflow. */
  body: string;
  dir: string;
  depth: number;
  files: WorkflowFile[];
  subs: Workflow[];
};

type Fail = (file: string, field: string | null, problem: string) => never;
const fail: Fail = (file, field, problem) => {
  throw new AgentConfigError(file, field, problem);
};

function mapping(data: unknown, file: string, keys: readonly string[]) {
  if (typeof data !== "object" || data === null || Array.isArray(data)) {
    fail(file, null, "frontmatter must be a YAML mapping");
  }
  const raw = data as Record<string, unknown>;
  for (const key of Object.keys(raw)) {
    if (!keys.includes(key)) {
      fail(file, key, `unknown key (expected ${keys.join(", ")})`);
    }
  }
  return raw;
}

function oneLine(raw: Record<string, unknown>, file: string): string {
  const v = raw.description;
  if (typeof v !== "string" || v.trim() === "") {
    fail(file, "description", "must be a non-empty string");
  }
  const text = (v as string).trim();
  if (text.includes("\n")) fail(file, "description", "must be one line");
  if (text.length > DESCRIPTION_MAX) {
    fail(file, "description", `must be at most ${DESCRIPTION_MAX} characters`);
  }
  return text;
}

function checkName(raw: Record<string, unknown>, file: string, want: string) {
  if (raw.name !== want) {
    fail(file, "name", `must be "${want}" (the file or folder name)`);
  }
}

/** Every `.md` below `dir`, and the subfolders that hold their own `WORKFLOW.md`. */
function scan(dir: string, rel: string, out: { md: string[]; subs: string[] }) {
  for (const e of readdirSync(join(dir, rel), { withFileTypes: true })) {
    const path = rel ? `${rel}/${e.name}` : e.name;
    if (e.isDirectory()) {
      if (existsSync(join(dir, path, "WORKFLOW.md"))) out.subs.push(path);
      else scan(dir, path, out);
    } else if (e.isFile() && e.name.endsWith(".md") && path !== "WORKFLOW.md") {
      out.md.push(path);
    }
  }
}

function readFile(
  dir: string,
  path: string,
  agentsDir: string | undefined,
  kindKeys: readonly string[],
): WorkflowFile {
  const file = join(dir, path);
  const base = basename(path, ".md");
  const { data } = splitFrontmatter(readFileSync(file, "utf8"), file);
  const raw = mapping(data, file, [...FILE_KEYS, ...kindKeys]);
  checkName(raw, file, base);
  const out: WorkflowFile = {
    name: base,
    path,
    group: path.includes("/") ? path.slice(0, path.lastIndexOf("/")) : "",
    description: oneLine(raw, file),
    extra: pick(raw, kindKeys),
  };
  const { agent, gate, next, order } = raw;
  if (agent !== undefined) {
    if (typeof agent !== "string" || !NAME.test(agent)) {
      fail(file, "agent", "must be an agent id");
    }
    if (
      agentsDir &&
      !existsSync(join(agentsDir, agent as string, "agent.md"))
    ) {
      fail(file, "agent", `"${agent}" is not an agent in agents/`);
    }
    out.agent = agent as string;
  }
  if (gate !== undefined) {
    if (gate !== "human") fail(file, "gate", "must be human");
    out.gate = "human";
  }
  if (next !== undefined) {
    if (!Array.isArray(next) || next.some((n) => typeof n !== "string")) {
      fail(file, "next", "must be a list of file or sub-workflow names");
    }
    out.next = (next as string[]).map((n) => n.trim());
  }
  if (order !== undefined) {
    if (!Number.isInteger(order)) fail(file, "order", "must be an integer");
    out.order = order as number;
  }
  return out;
}

function pick(raw: Record<string, unknown>, keys: readonly string[]) {
  const out: Record<string, unknown> = {};
  for (const k of keys) if (raw[k] !== undefined) out[k] = raw[k];
  return out;
}

function kindOf(raw: Record<string, unknown>, file: string): WorkflowKind {
  if (raw.kind === undefined) return DEFAULT_KIND;
  if (!isWorkflowKind(raw.kind)) {
    fail(
      file,
      "kind",
      `must be one of ${Object.keys(WORKFLOW_KINDS).join(", ")}`,
    );
  }
  return raw.kind as WorkflowKind;
}

/** Loads the workflow in `dir`; `agentsDir` makes `agent:` keys checked against it. */
export function loadWorkflow(
  dir: string,
  depth = 1,
  agentsDir?: string,
): Workflow {
  const file = join(dir, "WORKFLOW.md");
  if (!existsSync(file)) fail(file, null, "not found");
  if (depth > MAX_DEPTH) {
    fail(file, "depth", `workflows nest at most ${MAX_DEPTH} deep`);
  }
  const { data, body } = splitFrontmatter(readFileSync(file, "utf8"), file);
  const head = mapping(data, file, [
    ...ROOT_KEYS,
    ...Object.values(WORKFLOW_KINDS).flatMap((k) => k.rootKeys),
  ]);
  const kind = kindOf(head, file);
  const def = kindDef(kind);
  const raw = mapping(data, file, [...ROOT_KEYS, ...def.rootKeys]);
  const name = basename(dir);
  if (!NAME.test(name)) {
    fail(file, null, "folder name must be lowercase letters, digits or -");
  }
  checkName(raw, file, name);
  const found: { md: string[]; subs: string[] } = { md: [], subs: [] };
  scan(dir, "", found);
  const files = found.md
    .sort()
    .map((p) => readFile(dir, p, agentsDir, def.fileKeys));
  const subs = found.subs
    .sort()
    .map((p) => loadWorkflow(join(dir, p), depth + 1, agentsDir));
  const names = new Set<string>();
  for (const [label, item, path] of [
    ...files.map((f) => ["name", f.name, f.path] as const),
    ...subs.map((s) => ["name", s.name, `${s.name}/WORKFLOW.md`] as const),
  ]) {
    if (names.has(item)) {
      fail(join(dir, path), label, `"${item}" is used twice in ${name}`);
    }
    names.add(item);
  }
  for (const f of files) {
    const missing = (f.next ?? []).find((n) => !names.has(n));
    if (missing !== undefined) {
      fail(
        join(dir, f.path),
        "next",
        `"${missing}" is not a file or sub-workflow of ${name}`,
      );
    }
  }
  const wf: Workflow = {
    name,
    description: oneLine(raw, file),
    kind,
    settings: pick(raw, def.rootKeys),
    body,
    dir,
    depth,
    files,
    subs,
  };
  def.check?.(wf);
  return wf;
}

/** The sub-workflow at `path` (names below `wf`), or undefined. */
export function findSub(wf: Workflow, path: string[]): Workflow | undefined {
  let at: Workflow | undefined = wf;
  for (const name of path) at = at?.subs.find((s) => s.name === name);
  return at;
}

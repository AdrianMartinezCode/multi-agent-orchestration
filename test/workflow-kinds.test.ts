// Workflow kinds (ADR 0122): `kind:` in WORKFLOW.md picks the kind, `sequence`
// by default; a kind adds frontmatter keys, a check, a router note and a view.
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { loadWorkflow } from "../src/adapters/definitions/workflows.ts";
import { AgentConfigError } from "../src/core/domain/agent-config/errors.ts";
import { WORKFLOW_KINDS } from "../src/core/domain/workflows/kinds/index.ts";
import { renderRouter } from "../src/core/domain/workflows/router.ts";

let root: string;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "workflow-kinds-"));
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

function put(path: string, content: string): void {
  const file = join(root, path);
  mkdirSync(join(file, ".."), { recursive: true });
  writeFileSync(file, content);
}

const ADAPTIVE_STEP = "---\nname: a\ndescription: d\nwhen: always\n---\n";

function wf(front: string): string {
  put("x/WORKFLOW.md", `---\nname: x\ndescription: d\n${front}---\nBody.\n`);
  return join(root, "x");
}

describe("workflow kinds", () => {
  it("defaults to sequence, with no settings or extras", () => {
    const dir = wf("");
    put("x/a.md", "---\nname: a\ndescription: d\n---\n");
    const w = loadWorkflow(dir);
    expect(w.kind).toBe("sequence");
    expect(w.settings).toEqual({});
    expect(w.files[0]?.extra).toEqual({});
    expect(renderRouter(w, "x")).not.toContain("Kind:");
  });

  // A verification loop needs a maker and a verifier: test/verification-loop.test.ts.
  it.each(Object.keys(WORKFLOW_KINDS).filter((k) => k !== "verification-loop"))(
    "loads kind %s",
    (kind) => {
      // An adaptive workflow needs a step library (ADR 0120).
      if (kind === "adaptive") put("x/a.md", ADAPTIVE_STEP);
      expect(loadWorkflow(wf(`kind: ${kind}\n`)).kind).toBe(kind);
    },
  );

  it("names the router's kind when it is not a sequence", () => {
    put("x/a.md", ADAPTIVE_STEP);
    const w = loadWorkflow(wf("kind: adaptive\n"));
    expect(renderRouter(w, "x")).toContain("Kind: adaptive.");
  });

  it("rejects an unknown kind naming the field", () => {
    try {
      loadWorkflow(wf("kind: spiral\n"));
      expect.unreachable();
    } catch (e) {
      expect(e).toBeInstanceOf(AgentConfigError);
      expect((e as AgentConfigError).field).toBe("kind");
    }
  });

  it("rejects a key no kind declares", () => {
    try {
      loadWorkflow(wf("kind: sequence\nmax_rounds: 3\n"));
      expect.unreachable();
    } catch (e) {
      expect((e as AgentConfigError).field).toBe("max_rounds");
    }
  });
});

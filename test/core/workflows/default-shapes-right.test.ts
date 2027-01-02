// "How we know a default is right" (docs/plan/workflow-graphs/w6-defaults.md),
// for every file in `defaults/`, so a new default only needs its file.
import { existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { FsDefaultShapeReader } from "../../../src/features/workflows/adapters/out/fs/fs-default-shape.reader.ts";
import { checkGraph } from "../../../src/features/workflows/domain/model/graph-check.ts";
import { knownShapeOf } from "../../../src/features/workflows/domain/model/shape-nesting.ts";
import type { ShapeDraft } from "../../../src/features/workflows/domain/model/shape-request.ts";
import { DEFINITIONS } from "../../definitions.ts";

const root = DEFINITIONS;
const folders = (path: string) =>
  readdirSync(join(root, path), { withFileTypes: true })
    .filter((e) => e.isDirectory())
    .map((e) => e.name);

const parts = {
  agents: folders("agents").filter((id) =>
    existsSync(join(root, "agents", id, "agent.md")),
  ),
  teams: folders("teams"),
  shapes: {},
};

const files = new FsDefaultShapeReader().all();
const drafts: readonly ShapeDraft[] = files.flatMap((f) =>
  "draft" in f ? [f.draft] : [],
);

describe("the default shapes", () => {
  it("all read", () => {
    expect(files.flatMap((f) => ("problems" in f ? [f] : []))).toEqual([]);
  });

  it.each(drafts)("$name passes the check", (draft) => {
    // A shape may nest another default.
    const shapes = Object.fromEntries(
      drafts.map((d) => [d.name, knownShapeOf(d.graph, d.name, {})]),
    );
    expect(checkGraph(draft.graph, { ...parts, shapes })).toEqual([]);
  });
});

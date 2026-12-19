// Held-out cases live outside every checkout, in <data>/evals-holdout/<target>/<case>.md
// (ADR 0162 §4, amended by ADR 0167). An evals-holdout folder under an owner's evals/
// is a load error.
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { loadCases } from "../../../src/features/evals/adapters/cases.ts";
import { loadHoldout } from "../../../src/features/evals/adapters/holdout.ts";

const caseText = (suite = "regression"): string =>
  `---\nsuite: ${suite}\nworkspace: fixture:small-ts\nchecks:\n  - { dim: success, state: completed }\n---\nTask text.\n`;

const put = (root: string, rel: string, text: string): void => {
  const file = join(root, rel);
  mkdirSync(join(file, ".."), { recursive: true });
  writeFileSync(file, text);
};

describe("loadHoldout", () => {
  it("reads a case at <data>/evals-holdout/<target>/<case>.md as held out for that target", () => {
    const data = mkdtempSync(join(tmpdir(), "holdout-data-"));
    put(data, "evals-holdout/scout/c1.md", caseText());
    const load = loadHoldout(data);
    expect(load.errors).toEqual([]);
    expect(load.cases.map((c) => [c.target, c.id, c.heldout, c.suite])).toEqual(
      [["scout", "c1", true, "regression"]],
    );
  });

  it("takes the target folder verbatim, for a team and a plugin agent", () => {
    const data = mkdtempSync(join(tmpdir(), "holdout-data-"));
    put(data, "evals-holdout/team:evals/t.md", caseText("capability"));
    put(data, "evals-holdout/acme.helper/h.md", caseText());
    const load = loadHoldout(data);
    expect(load.errors).toEqual([]);
    expect(load.cases.map((c) => `${c.target}/${c.id}`).sort()).toEqual([
      "acme.helper/h",
      "team:evals/t",
    ]);
  });

  it("reports a bad case with its file and loads the others", () => {
    const data = mkdtempSync(join(tmpdir(), "holdout-data-"));
    put(data, "evals-holdout/scout/ok.md", caseText());
    put(data, "evals-holdout/scout/bad.md", "just text\n");
    const load = loadHoldout(data);
    expect(load.cases.map((c) => c.id)).toEqual(["ok"]);
    expect(load.errors.map((e) => e.file.split("/").pop())).toEqual(["bad.md"]);
  });

  it("returns nothing when the folder does not exist", () => {
    expect(loadHoldout(join(tmpdir(), "no-such-data-xyz"))).toEqual({
      cases: [],
      errors: [],
    });
  });
});

describe("an evals-holdout folder inside the repo", () => {
  it("is a load error under agents and teams, core or plugin, and its cases are not loaded", () => {
    const core = mkdtempSync(join(tmpdir(), "holdout-core-"));
    const plug = mkdtempSync(join(tmpdir(), "holdout-plug-"));
    put(core, "agents/scout/evals/evals-holdout/c1.md", caseText());
    put(core, "agents/scout/evals/regression/ok.md", caseText());
    put(core, "teams/dev/evals/evals-holdout/t.md", caseText());
    put(plug, "agents/helper/evals/evals-holdout/p.md", caseText());
    const load = loadCases([
      { definitionsDir: core },
      { definitionsDir: plug, plugin: "acme" },
    ]);
    expect(load.cases.map((c) => `${c.target}/${c.id}`)).toEqual(["scout/ok"]);
    expect(load.errors).toHaveLength(3);
    for (const e of load.errors) {
      expect(e.file).toContain("evals-holdout");
      expect(e.message).toMatch(
        /held-out cases live in <data>\/evals-holdout\/<target>\/, outside the repo; not loaded/,
      );
    }
  });
});

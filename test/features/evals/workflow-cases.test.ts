// The cases on how an agent comes by its workflow read, and the patterns on the
// line they ask for take the answers they are meant for.
import { expect, it } from "vitest";
import { loadCases } from "../../../src/features/evals/adapters/out/fs/cases.ts";
import { DEFINITIONS } from "../../definitions.ts";

const load = loadCases([{ definitionsDir: DEFINITIONS }]);

it.each([
  ["lead", "draws-its-own-workflow", "Done.\n**Workflow:** `drawn`", true],
  ["lead", "draws-its-own-workflow", "Done.\nWorkflow: stored x", false],
  ["lead", "uses-a-stored-workflow", "- Workflow: stored `quick-change`", true],
  ["lead", "uses-a-stored-workflow", "Workflow: drawn", false],
  ["planner", "small-stays-stored", "**Shape:** `quick-change`\nSmall", true],
  ["planner", "small-stays-stored", "Shape: 8ab88003", false],
])("%s/%s on %j is %s", (target, id, answer, ok) => {
  const found = load.cases.find((c) => c.target === target && c.id === id);
  const check = found?.checks.find((c) => c.kind === "result_matches");
  if (check?.kind !== "result_matches") throw new Error(`no pattern in ${id}`);
  expect(new RegExp(check.pattern, "i").test(answer)).toBe(ok);
});

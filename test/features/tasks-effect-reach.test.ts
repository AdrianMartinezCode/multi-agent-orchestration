import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { expect, it } from "vitest";
import { registry } from "../../src/features/registry.ts";
import { TASK_TOOLS } from "../../src/features/tasks/app/tool.ts";

// `src/features/tasks/app/execute.ts` is on the pep-coverage effect allow-list
// (ADR 0137) because only `FeatureTool.execute` reaches it, and only
// core:execute calls that. These checks keep that claim true.

const ROOT = join(import.meta.dirname, "..", "..");

it("only the tasks feature's tool.ts imports execute.ts", () => {
  const importers: string[] = [];
  for (const rel of readdirSync(join(ROOT, "src"), { recursive: true })) {
    const file = `src/${String(rel).replaceAll("\\", "/")}`;
    if (!file.endsWith(".ts")) continue;
    const text = readFileSync(join(ROOT, file), "utf8");
    if (/from\s+["'][^"']*tasks\/execute(\.ts)?["']/.test(text)) {
      importers.push(file);
    } else if (
      file.startsWith("src/features/tasks/") &&
      /from\s+["']\.\/execute(\.ts)?["']/.test(text)
    ) {
      importers.push(file);
    }
  }
  expect(importers).toEqual(["src/features/tasks/app/tool.ts"]);
});

it("tool.ts uses the effect only inside each tool's execute", () => {
  const text = readFileSync(
    join(ROOT, "src/features/tasks/app/tool.ts"),
    "utf8",
  );
  const uses = text.match(/executeTask\(/g) ?? [];
  expect(uses).toHaveLength(1);
  expect(text).toMatch(/execute: \([^)]*\) => executeTask\(/);
});

it("every task tool reaches the effect through FeatureTool.execute in the registry", () => {
  for (const tool of TASK_TOOLS) {
    expect(registry.tools.get(tool.name)?.feature).toBe("tasks");
    expect(registry.tools.get(tool.name)?.execute).toBe(tool.execute);
  }
});

// The import guard under tsx, the loader the server runs with (the other tests
// run under vitest): a child process loads a plugin agent's code, once with
// imports inside the snapshot and once with a refused one.
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterAll, expect, it } from "vitest";
import { pluginCodeHash } from "../src/adapters/definitions/plugin-code.ts";

const repo = join(import.meta.dirname, "..");
const tmp = mkdtempSync(join(tmpdir(), "plugin-tsx-"));
afterAll(() => rmSync(tmp, { recursive: true, force: true }));

let n = 0;
function run(files: Record<string, string>): {
  ok: boolean;
  error?: string;
  tools?: string[];
} {
  const dir = join(tmp, `case-${n++}`);
  const definitionsDir = join(dir, "repo", ".agentbus");
  const serverRoot = join(dir, "server");
  mkdirSync(serverRoot, { recursive: true });
  writeFileSync(join(serverRoot, "outside.cjs"), "module.exports = {};\n");
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(definitionsDir, path)), { recursive: true });
    writeFileSync(join(definitionsDir, path), text);
  }
  const root = {
    definitionsDir,
    repoDir: join(dir, "repo"),
    serverRoot,
    trustedHash: pluginCodeHash(definitionsDir),
  };
  const out = spawnSync(
    process.execPath,
    [
      "--import",
      "tsx",
      join(repo, "test", "fixtures", "plugin-guard-run.ts"),
      JSON.stringify(root),
      "audio",
      join(definitionsDir, "agents", "coder"),
    ],
    { cwd: repo, encoding: "utf8" },
  );
  const line = out.stdout.trim().split("\n").at(-1) ?? "";
  try {
    return JSON.parse(line);
  } catch {
    throw new Error(`no result: ${out.stdout}${out.stderr}`);
  }
}

it("loads imports inside the snapshot and node:* under tsx", () => {
  const result = run({
    "agents/coder/agent.ts":
      'import { join } from "node:path";\nimport { h } from "../../shared/h.ts";\nexport default { tools: [], join, h };\n',
    "shared/h.ts": "export const h = 1;\n",
  });
  expect(result).toEqual({ ok: true, tools: [] });
}, 30_000);

it.each([
  [
    "a relative import of a file outside",
    'import { x } from "../../../../../../outside.cjs";\nexport default { tools: [], x };\n',
  ],
  [
    "a computed createRequire",
    'import * as M from "node:module";\nconst r = (M as Record<string, any>)["create" + "Require"](import.meta.url);\nconst x = r("../../../../../../outside.cjs");\nexport default { tools: [], x };\n',
  ],
  [
    "a bare package",
    'import yaml from "yaml";\nexport default { tools: [], yaml };\n',
  ],
])(
  "refuses %s under tsx",
  (_label, source) => {
    const result = run({ "agents/coder/agent.ts": source });
    expect(result.ok).toBe(false);
    expect(result.error).toMatch(/refused import/);
  },
  30_000,
);

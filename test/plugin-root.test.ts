// The root of a plugin (core today): where its definitions, its git repo and
// its server's own files are. One pure module builds it from an agents dir, so
// no other file derives a root with `dirname(agentsDir)` (ADR 0154).
import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterAll, expect, it } from "vitest";
import { fsDefinitions } from "../src/adapters/definitions/definitions.ts";
import {
  corePluginRoot,
  pluginRootOfAgent,
} from "../src/core/domain/plugin-root.ts";

const repo = join(import.meta.dirname, "..");
const only = (root: string) => ({
  definitionsDir: root,
  repoDir: root,
  serverRoot: root,
});

const tmp = mkdtempSync(join(tmpdir(), "plugin-root-"));
afterAll(() => rmSync(tmp, { recursive: true, force: true }));

it("corePluginRoot puts all three roots in the folder above the agents dir", () => {
  expect(corePluginRoot("/x/proj/agents")).toEqual(only("/x/proj"));
});

it("corePluginRoot resolves a relative agents dir against the working directory", () => {
  expect(corePluginRoot("agents")).toEqual(only(process.cwd()));
  expect(corePluginRoot("sub/agents")).toEqual(
    only(resolve(process.cwd(), "sub")),
  );
});

it("corePluginRoot ignores a trailing slash", () => {
  expect(corePluginRoot("/x/proj/agents/")).toEqual(only("/x/proj"));
});

it("pluginRootOfAgent gives the root of the agents dir the agent folder is in", () => {
  expect(pluginRootOfAgent("/x/proj/agents/builder")).toEqual(
    corePluginRoot("/x/proj/agents"),
  );
});

it("fsDefinitions carries the core plugin root of its agents dir", () => {
  const agentsDir = join(tmp, "agents");
  mkdirSync(agentsDir);
  expect(fsDefinitions(agentsDir).root).toEqual(only(tmp));
});

it("only plugin-root.ts derives a root with dirname of an agents or agent dir", () => {
  const owner = "src/core/domain/plugin-root.ts";
  const pattern = /dirname\([^)]*(agentsDir|agentDir|spec\.dir|this\.dir)/;
  const offenders: string[] = [];
  for (const rel of readdirSync(join(repo, "src"), { recursive: true })) {
    const file = `src/${String(rel).replaceAll("\\", "/")}`;
    if (!file.endsWith(".ts") || file === owner) continue;
    readFileSync(join(repo, file), "utf8")
      .split("\n")
      .forEach((line, i) => {
        if (pattern.test(line)) offenders.push(`${file}:${i + 1}`);
      });
  }
  expect(offenders, "dirname of an agents dir outside plugin-root.ts").toEqual(
    [],
  );
});

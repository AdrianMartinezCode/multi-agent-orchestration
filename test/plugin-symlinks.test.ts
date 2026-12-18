// A symlink inside a plugin's `.agentbus/` is never followed to run code
// (ADR 0154): the trust hash and the snapshot copy see paths, not links, so a
// link in an imported path is a load error and nothing is copied or loaded
// through it. Fails closed, for a link inside the plugin and one that leaves it.
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { loadAllAgents } from "../src/adapters/definitions/agents.ts";
import { fsDefinitions } from "../src/adapters/definitions/definitions.ts";
import { pluginCodeHash } from "../src/adapters/definitions/plugin-code.ts";
import {
  snapshotDirOf,
  snapshotPluginCode,
} from "../src/adapters/definitions/plugin-snapshot.ts";
import type { PluginRoot } from "../src/core/domain/plugin-root.ts";

const FIXTURE = join(import.meta.dirname, "fixtures", "plugins", "audio");

const tmp = mkdtempSync(join(tmpdir(), "plugin-links-"));
afterAll(() => rmSync(tmp, { recursive: true, force: true }));

let n = 0;
function put(file: string, text: string): void {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, text);
}

const CODER_MD =
  "---\nname: Coder\ndescription: d\nrunner: code\ncan_message: []\n---\nBody.\n";
const importing = (spec: string) =>
  `import { v } from "${spec}";\nexport default { tools: [], v };\n`;

/** A core project with one agent; returns its agents dir. */
function coreProject(): string {
  const agentsDir = join(tmp, `core-${n++}`, "agents");
  put(
    join(agentsDir, "base", "agent.md"),
    "---\nname: Base\ndescription: d\nrunner: claude-sdk\nmodel: sonnet\nworkspace: .\ncan_message: []\n---\nYou are base.\n",
  );
  return agentsDir;
}

/**
 * A copy of the audio fixture with a `coder` agent whose code is `agentTs`,
 * `files` written below `.agentbus/`, then `link` called with the repo, for a symlink.
 */
function plugin(
  agentTs: string,
  files: Record<string, string>,
  link: (repoDir: string) => void,
): PluginRoot {
  const repoDir = join(tmp, `audio-${n++}`);
  cpSync(FIXTURE, repoDir, { recursive: true });
  const defs = join(repoDir, ".agentbus");
  put(join(defs, "agents", "coder", "agent.md"), CODER_MD);
  put(join(defs, "agents", "coder", "agent.ts"), agentTs);
  for (const [path, text] of Object.entries(files)) {
    put(join(defs, path), text);
  }
  link(repoDir);
  const serverRoot = join(tmp, `server-${n++}`);
  mkdirSync(serverRoot);
  return {
    definitionsDir: defs,
    repoDir,
    serverRoot,
    trustedHash: pluginCodeHash(defs),
  };
}

function errorOf(agentsDir: string, root: PluginRoot): string {
  const agent = loadAllAgents(agentsDir, [root]).find(
    (a) => a.id === "audio.coder",
  );
  if (!agent) throw new Error("no agent audio.coder");
  try {
    agent.load();
  } catch (err) {
    return (err as Error).message;
  }
  throw new Error("audio.coder loaded");
}

const ids = (agentsDir: string, root: PluginRoot) =>
  fsDefinitions(agentsDir, [root])
    .specs()
    .map((s) => s.id)
    .sort();

describe("a symlink inside .agentbus/", () => {
  const links = {
    "a folder inside the plugin": () =>
      plugin(
        importing("../../shared/lib/v.ts"),
        { "real-lib/v.ts": "export const v = 1;\n" },
        (repo) =>
          symlinkSync(
            join(repo, ".agentbus", "real-lib"),
            join(repo, ".agentbus", "shared", "lib"),
          ),
      ),
    "a folder that leaves the plugin's repo": () => {
      const outside = join(tmp, `outside-${n++}`);
      put(join(outside, "v.ts"), "export const v = 1;\n");
      return plugin(importing("../../shared/lib/v.ts"), {}, (repo) =>
        symlinkSync(outside, join(repo, ".agentbus", "shared", "lib")),
      );
    },
    "a file inside the plugin": () =>
      plugin(
        importing("../../shared/v.ts"),
        { "real-v.ts": "export const v = 1;\n" },
        (repo) =>
          symlinkSync(
            join(repo, ".agentbus", "real-v.ts"),
            join(repo, ".agentbus", "shared", "v.ts"),
          ),
      ),
    "the agent's own agent.ts": () =>
      plugin("export default { tools: [] };\n", {}, (repo) => {
        const agentTs = join(repo, ".agentbus", "agents", "coder", "agent.ts");
        put(
          join(repo, ".agentbus", "real-agent.ts"),
          "export default { tools: [] };\n",
        );
        rmSync(agentTs);
        symlinkSync(join(repo, ".agentbus", "real-agent.ts"), agentTs);
      }),
  };

  it.each(Object.keys(links) as (keyof typeof links)[])(
    "is a load error naming the link for %s, and the other agents still load",
    (name) => {
      const agentsDir = coreProject();
      const root = links[name]();
      expect(errorOf(agentsDir, root)).toMatch(/symlink/);
      expect(ids(agentsDir, root)).toEqual([
        "audio.mixer",
        "audio.reviewer",
        "base",
      ]);
    },
  );

  it.each(Object.keys(links) as (keyof typeof links)[])(
    "makes no snapshot copy for %s",
    (name) => {
      const root = links[name]();
      expect(() => snapshotPluginCode(root, "audio")).toThrow(/symlink/);
      expect(
        existsSync(
          snapshotDirOf(root.serverRoot, "audio", root.trustedHash ?? ""),
        ),
      ).toBe(false);
    },
  );

  it("does not list an agent whose folder is a link", () => {
    const agentsDir = coreProject();
    const root = plugin("export default { tools: [] };\n", {}, (repo) => {
      const folder = join(repo, ".agentbus", "agents", "coder");
      cpSync(folder, join(repo, ".agentbus", "real-coder"), {
        recursive: true,
      });
      rmSync(folder, { recursive: true });
      symlinkSync(join(repo, ".agentbus", "real-coder"), folder);
    });
    expect(ids(agentsDir, root)).toEqual([
      "audio.mixer",
      "audio.reviewer",
      "base",
    ]);
  });

  it("still loads a plugin with no link, from the copy", () => {
    const agentsDir = coreProject();
    const root = plugin(
      importing("../../shared/v.ts"),
      { "shared/v.ts": "export const v = 1;\n" },
      () => {},
    );
    expect(ids(agentsDir, root)).toContain("audio.coder");
    expect(existsSync(snapshotPluginCode(root, "audio"))).toBe(true);
  });
});

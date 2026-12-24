// The load errors of a plugin (ADR 0154, step E1b): each names file and field,
// affects only the plugin or entity that has it, and leaves core and the other
// plugins loading. Code errors leave the plugin's markdown-only agents loading.
import {
  chmodSync,
  cpSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { capabilityOutputDir } from "../src/adapters/capabilities/registry.ts";
import { loadAllAgents } from "../src/adapters/definitions/agents.ts";
import { fsDefinitions } from "../src/adapters/definitions/definitions.ts";
import { pluginCodeHash } from "../src/adapters/definitions/plugin-code.ts";
import type { PluginRoot } from "../src/core/domain/plugin-root.ts";
import type { AgentSpec } from "../src/core/domain/types.ts";

const repo = join(import.meta.dirname, "..");
const FIXTURE = join(import.meta.dirname, "fixtures", "plugins", "audio");

const tmp = mkdtempSync(join(tmpdir(), "plugin-errors-"));
afterAll(() => rmSync(tmp, { recursive: true, force: true }));

let n = 0;
function put(file: string, text: string): void {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, text);
}

const agentMd = (extra = "", runner = "claude-sdk") =>
  `---\nname: X\ndescription: d\nrunner: ${runner}\n${runner === "code" ? "" : "model: sonnet\n"}can_message: []\n${extra}---\nBody.\n`;

/** A core project with `base`; returns its agents dir. */
function coreProject(): string {
  const agentsDir = join(tmp, `core-${n++}`, "agents");
  put(
    join(agentsDir, "base", "agent.md"),
    "---\nname: Base\ndescription: A tiny core agent.\nrunner: claude-sdk\nmodel: sonnet\nworkspace: .\ncan_message: []\n---\nYou are base.\n",
  );
  return agentsDir;
}

/** A copy of the audio fixture, `files` (below `.agentbus/`) written over it, as plugin `id`. */
function plugin(
  files: Record<string, string> = {},
  opts: { id?: string; trustedHash?: string } = {},
): PluginRoot {
  const id = opts.id ?? "audio";
  const repoDir = join(tmp, `${id}-${n++}`);
  cpSync(FIXTURE, repoDir, { recursive: true });
  if (id !== "audio") {
    put(
      join(repoDir, ".agentbus", "plugin.md"),
      `---\nid: ${id}\nname: ${id}\nversion: 0.1.0\ndescription: d\n---\n`,
    );
    // The copied mixer names the audio plugin's skill.
    put(
      join(repoDir, ".agentbus", "agents", "mixer", "agent.md"),
      agentMd("workspace: .\n"),
    );
  }
  for (const [path, text] of Object.entries(files)) {
    put(join(repoDir, ".agentbus", path), text);
  }
  return {
    definitionsDir: join(repoDir, ".agentbus"),
    repoDir,
    serverRoot: repo,
    ...(opts.trustedHash && { trustedHash: opts.trustedHash }),
  };
}

const ids = (agentsDir: string, roots: PluginRoot[]) =>
  fsDefinitions(agentsDir, roots)
    .specs()
    .map((s) => s.id)
    .sort();

function errorOf(agentsDir: string, roots: PluginRoot[], id: string): string {
  const agent = loadAllAgents(agentsDir, roots).find((a) => a.id === id);
  if (!agent) throw new Error(`no agent ${id}`);
  try {
    agent.load();
  } catch (err) {
    return (err as Error).message;
  }
  throw new Error(`${id} loaded`);
}

/** The other plugin, untouched: its agents must load beside any broken one. */
const other = () => plugin({}, { id: "video" });
const OTHER = ["video.mixer", "video.reviewer"];

const CODE_MD = agentMd("", "code");
const GOOD_CODE = 'export default { tools: [] };\nimport "node:path";\n';

describe("a plugin agent's fields", () => {
  it("refuses a rules/*.pl file in the agent's folder, leaving the rest", () => {
    const agentsDir = coreProject();
    const broken = plugin({ "agents/mixer/rules/x.pl": "rule(a,b,c,d).\n" });
    expect(errorOf(agentsDir, [broken, other()], "audio.mixer")).toMatch(
      /rules[/\\]x\.pl.*\.pl/s,
    );
    expect(ids(agentsDir, [broken, other()])).toEqual(
      ["audio.reviewer", "base", ...OTHER].sort(),
    );
  });

  it("refuses a .pl file elsewhere in the plugin and loads only that plugin's nothing", () => {
    const agentsDir = coreProject();
    const broken = plugin({ "shared/x.pl": "rule(a,b,c,d).\n" });
    const { errors } = fsDefinitions(agentsDir, [broken, other()]).plugins();
    expect(errors.map((e) => e.message).join("\n")).toMatch(/x\.pl/);
    expect(ids(agentsDir, [broken, other()])).toEqual(["base", ...OTHER]);
  });

  it.each([
    ["manages_tasks", "manages_tasks: true\n"],
    ["handles_feedback", "handles_feedback: true\n"],
    ["claude_memory", "claude_memory: read\n"],
    ["manages_plugins", "manages_plugins: true\n"],
    ["judges_evals", "judges_evals: true\n"],
    ["runs_evals", "runs_evals: lead\n"],
    ["labels_evals", "labels_evals: true\n"],
  ])("refuses %s, naming the agent.md and the field", (field, line) => {
    const agentsDir = coreProject();
    const broken = plugin({ "agents/mixer/agent.md": agentMd(line) });
    expect(errorOf(agentsDir, [broken, other()], "audio.mixer")).toMatch(
      new RegExp(`mixer[/\\\\]agent\\.md.*"${field}"`, "s"),
    );
    expect(ids(agentsDir, [broken, other()])).toEqual(
      ["audio.reviewer", "base", ...OTHER].sort(),
    );
  });

  it("refuses a devserver capability", () => {
    const agentsDir = coreProject();
    const broken = plugin({
      "agents/mixer/agent.md": agentMd("capabilities: [devserver]\n"),
    });
    expect(errorOf(agentsDir, [broken, other()], "audio.mixer")).toMatch(
      /mixer[/\\]agent\.md.*"capabilities".*devserver/s,
    );
    expect(ids(agentsDir, [broken, other()])).toEqual(
      ["audio.reviewer", "base", ...OTHER].sort(),
    );
  });

  it("still allows the same fields in a core agent", () => {
    const agentsDir = coreProject();
    writeFileSync(
      join(agentsDir, "base", "agent.md"),
      agentMd("manages_tasks: true\nworkspace: .\n"),
    );
    expect(ids(agentsDir, [plugin()])).toContain("base");
  });

  it("refuses a workspace outside the manifest's, leaving core and others", () => {
    const agentsDir = coreProject();
    const broken = plugin({
      "agents/mixer/agent.md": agentMd("workspace: ../elsewhere\n"),
    });
    expect(errorOf(agentsDir, [broken, other()], "audio.mixer")).toMatch(
      /mixer[/\\]agent\.md.*"workspace"/s,
    );
    expect(ids(agentsDir, [broken, other()])).toEqual(
      ["audio.reviewer", "base", ...OTHER].sort(),
    );
  });
});

describe("a plugin team's members", () => {
  it("refuses a member that is a core agent, leaving core and others", () => {
    const agentsDir = coreProject();
    const broken = plugin({
      "teams/dev/team.md":
        "---\nname: Dev\ndescription: d\nlead: mixer\nmembers: [base]\n---\n",
    });
    const defs = fsDefinitions(agentsDir, [broken, other()]);
    const { teams, errors } = defs.teams();
    expect(errors.map((e) => e.message).join("\n")).toMatch(
      /audio.*team\.md.*"members".*base/s,
    );
    expect(teams.map((t) => t.id)).toEqual(["video.dev"]);
    expect(defs.specs().map((s) => s.id)).toContain("base");
  });

  it("refuses a lead that is a core agent", () => {
    const agentsDir = coreProject();
    const broken = plugin({
      "teams/dev/team.md":
        "---\nname: Dev\ndescription: d\nlead: base\nmembers: [mixer]\n---\n",
    });
    const { errors } = fsDefinitions(agentsDir, [broken]).teams();
    expect(errors.map((e) => e.message).join("\n")).toMatch(/"lead".*base/s);
  });
});

describe("a plugin agent's output folder", () => {
  it("is under the server's root, not the plugin's repo", () => {
    const root = plugin();
    const spec = fsDefinitions(coreProject(), [root]).spec("audio.mixer");
    expect(spec?.serverRoot).toBe(repo);
    expect(capabilityOutputDir(spec as AgentSpec, "browser")).toBe(
      join(repo, "data", "capabilities", "browser", "audio.mixer"),
    );
  });
});

describe("a plugin's code", () => {
  const withCode = (extra: Record<string, string> = {}) => ({
    "agents/coder/agent.md": CODE_MD,
    "agents/coder/agent.ts": GOOD_CODE,
    ...extra,
  });

  function hashOf(files: Record<string, string>): string {
    return pluginCodeHash(plugin(files).definitionsDir);
  }

  it("refuses runner: code while untrusted, and loads the markdown agents", () => {
    const agentsDir = coreProject();
    const root = plugin(withCode());
    expect(errorOf(agentsDir, [root, other()], "audio.coder")).toMatch(
      /coder[/\\]agent\.md.*"runner".*trust/s,
    );
    expect(ids(agentsDir, [root, other()])).toEqual(
      ["audio.mixer", "audio.reviewer", "base", ...OTHER].sort(),
    );
  });

  it("refuses an agent.ts under a markdown runner while untrusted", () => {
    const agentsDir = coreProject();
    const root = plugin({ "agents/mixer/agent.ts": GOOD_CODE });
    expect(errorOf(agentsDir, [root], "audio.mixer")).toMatch(
      /mixer[/\\]agent\.ts.*trust/s,
    );
    expect(ids(agentsDir, [root])).toEqual(["audio.reviewer", "base"]);
  });

  it("loads runner: code when trusted with the current hash", () => {
    const agentsDir = coreProject();
    const trustedHash = hashOf(withCode());
    const root = plugin(withCode(), { trustedHash });
    expect(ids(agentsDir, [root, other()])).toEqual(
      ["audio.coder", "audio.mixer", "audio.reviewer", "base", ...OTHER].sort(),
    );
  });

  it("refuses runner: code with a stale hash, and loads the rest", () => {
    const agentsDir = coreProject();
    const trustedHash = hashOf(withCode());
    const root = plugin(withCode(), { trustedHash });
    writeFileSync(
      join(root.definitionsDir, "agents", "coder", "agent.ts"),
      `${GOOD_CODE}// edited\n`,
    );
    expect(errorOf(agentsDir, [root, other()], "audio.coder")).toMatch(
      /coder[/\\]agent\.md.*"runner".*(?:stale|changed)/s,
    );
    expect(ids(agentsDir, [root, other()])).toEqual(
      ["audio.mixer", "audio.reviewer", "base", ...OTHER].sort(),
    );
  });

  it("allows node:* imports and imports inside .agentbus when trusted", () => {
    const agentsDir = coreProject();
    const files = withCode({
      "agents/coder/agent.ts":
        'import { join } from "node:path";\nimport { help } from "../../shared/help.ts";\nexport default { tools: [], join, help };\n',
      "shared/help.ts": 'import "node:fs";\nexport const help = 1;\n',
    });
    const root = plugin(files, { trustedHash: hashOf(files) });
    expect(ids(agentsDir, [root])).toContain("audio.coder");
  });

  it("errors on an import outside .agentbus even when trusted", () => {
    const agentsDir = coreProject();
    const files = withCode({
      "agents/coder/agent.ts":
        'import { x } from "../../../src/x.ts";\nexport default { tools: [], x };\n',
    });
    const root = plugin(files, { trustedHash: hashOf(files) });
    expect(errorOf(agentsDir, [root, other()], "audio.coder")).toMatch(
      /coder[/\\]agent\.ts.*\.\.\/\.\.\/\.\.\/src\/x\.ts.*outside/s,
    );
    expect(ids(agentsDir, [root, other()])).toEqual(
      ["audio.mixer", "audio.reviewer", "base", ...OTHER].sort(),
    );
  });

  it("errors on a bare package import even when trusted", () => {
    const agentsDir = coreProject();
    const files = withCode({
      "agents/coder/agent.ts":
        'import yaml from "yaml";\nexport default { tools: [], yaml };\n',
    });
    const root = plugin(files, { trustedHash: hashOf(files) });
    expect(errorOf(agentsDir, [root, other()], "audio.coder")).toMatch(
      /agent\.ts.*'yaml'.*package/s,
    );
    expect(ids(agentsDir, [root, other()])).toEqual(
      ["audio.mixer", "audio.reviewer", "base", ...OTHER].sort(),
    );
  });

  it.each([
    ["a non-literal import()", "const m = await import(name);\n"],
    ["a template import()", "const m = await import(`./$" + "{name}.ts`);\n"],
    ["a require()", 'const m = require("../../x.ts");\n'],
    ["a literal import()", 'const m = await import("../../x.ts");\n'],
  ])("errors on %s even when trusted", (_label, line) => {
    const agentsDir = coreProject();
    const files = withCode({
      "agents/coder/agent.ts": `export default { tools: [] };\nasync function f(name: string) { ${line} }\n`,
    });
    const root = plugin(files, { trustedHash: hashOf(files) });
    expect(errorOf(agentsDir, [root], "audio.coder")).toMatch(
      /agent\.ts.*import\(\)/s,
    );
  });

  it("errors on an import outside .agentbus found in an imported file", () => {
    const agentsDir = coreProject();
    const files = withCode({
      "agents/coder/agent.ts":
        'import { help } from "../../shared/help.ts";\nexport default { tools: [], help };\n',
      "shared/help.ts":
        'import x from "../../../src/x.ts";\nexport const help = x;\n',
    });
    const root = plugin(files, { trustedHash: hashOf(files) });
    expect(errorOf(agentsDir, [root], "audio.coder")).toMatch(
      /help\.ts.*outside/s,
    );
  });

  // Imports a regex scan misses and Node still loads: each is an error, never a load.
  it.each([
    [
      "a comment with quotes between import and from",
      "import { x /* the 'fast' path; (really) */ } from \"../../../src/x.ts\";\n",
      /outside/,
    ],
    [
      "an escaped specifier",
      'import { x } from "\\u002e\\u002e/\\u002e\\u002e/\\u002e\\u002e/src/x.ts";\n',
      /outside/,
    ],
    [
      "a hex-escaped specifier",
      "import { x } from '\\x2e\\x2e/\\x2e\\x2e/\\x2e\\x2e/src/x.ts';\n",
      /outside/,
    ],
    [
      "a comment inside import()",
      'const m = () => import /* */ ("../../../src/x.ts");\n',
      /import\(\)/,
    ],
    [
      "a file: URL",
      'import { x } from "file:///etc/x.ts";\n',
      /'file:\/\/\/etc\/x\.ts'.*(?:package|URL)/s,
    ],
    [
      "a data: URL",
      'import { x } from "data:text/javascript,export const x = 1";\n',
      /'data:.*(?:package|URL)/s,
    ],
    [
      "a relative import of a file that does not exist",
      'import { x } from "../../shared/missing.ts";\n',
      /missing\.ts.*does not exist/s,
    ],
  ])("errors on %s even when trusted", (_label, line, message) => {
    const agentsDir = coreProject();
    const files = withCode({
      "agents/coder/agent.ts": `${line}export default { tools: [] };\n`,
    });
    const root = plugin(files, { trustedHash: hashOf(files) });
    expect(errorOf(agentsDir, [root, other()], "audio.coder")).toMatch(message);
    expect(ids(agentsDir, [root, other()])).toEqual(
      ["audio.mixer", "audio.reviewer", "base", ...OTHER].sort(),
    );
  });

  it("errors on an escaped import found in an imported file", () => {
    const agentsDir = coreProject();
    const files = withCode({
      "agents/coder/agent.ts":
        'import { help } from "../../shared/help.ts";\nexport default { tools: [], help };\n',
      "shared/help.ts":
        'import x from "\\u002e\\u002e/\\u002e\\u002e/\\u002e\\u002e/src/x.ts";\nexport const help = x;\n',
    });
    const root = plugin(files, { trustedHash: hashOf(files) });
    expect(errorOf(agentsDir, [root], "audio.coder")).toMatch(
      /help\.ts.*outside/s,
    );
  });

  it("does not take import text in a string or comment for an import", () => {
    const agentsDir = coreProject();
    const files = withCode({
      "agents/coder/agent.ts":
        '// import "../../../src/x.ts"\nconst text = \'import y from "yaml"\';\nexport default { tools: [], text };\n',
    });
    const root = plugin(files, { trustedHash: hashOf(files) });
    expect(ids(agentsDir, [root])).toContain("audio.coder");
  });

  it("errors on an import outside .agentbus in a re-export", () => {
    const agentsDir = coreProject();
    const files = withCode({
      "agents/coder/agent.ts":
        'export * from "../../../src/x.ts";\nexport default { tools: [] };\n',
    });
    const root = plugin(files, { trustedHash: hashOf(files) });
    expect(errorOf(agentsDir, [root], "audio.coder")).toMatch(/outside/);
  });
});

describe("a plugin folder that is not a folder", () => {
  it.each(["agents", "workflows"])(
    "reports %s as a regular file as that plugin's error, leaving core and the others",
    (name) => {
      const agentsDir = coreProject();
      const broken = plugin();
      rmSync(join(broken.definitionsDir, name), { recursive: true });
      writeFileSync(join(broken.definitionsDir, name), "not a folder\n");
      const roots = [broken, other()];

      expect(() => loadAllAgents(agentsDir, roots)).not.toThrow();
      expect(ids(agentsDir, roots)).toEqual(["base", ...OTHER]);
      const defs = fsDefinitions(agentsDir, roots);
      expect(() => defs.workflows()).not.toThrow();
      expect(defs.workflows().workflows.map((w) => w.name)).toContain(
        "video.change",
      );
      const { errors } = defs.plugins();
      expect(errors.map((e) => e.message).join("\n")).toMatch(
        new RegExp(`${name}.*(?:folder|directory)`, "s"),
      );
    },
  );

  it.skipIf(process.getuid?.() === 0)(
    "reports an unreadable agents folder as that plugin's error",
    () => {
      const agentsDir = coreProject();
      const broken = plugin();
      const dir = join(broken.definitionsDir, "agents");
      chmodSync(dir, 0o000);
      try {
        const roots = [broken, other()];
        expect(() => loadAllAgents(agentsDir, roots)).not.toThrow();
        expect(ids(agentsDir, roots)).toEqual(["base", ...OTHER]);
      } finally {
        chmodSync(dir, 0o755);
      }
    },
  );
});

describe("the trust hash", () => {
  const files = {
    "agents/coder/agent.md": CODE_MD,
    "agents/coder/agent.ts":
      'import { help } from "../../shared/help.ts";\nexport default { tools: [], help };\n',
    "shared/help.ts": "export const help = 1;\n",
    "shared/unused.ts": "export const unused = 1;\n",
    "agents/coder/events.json": "{}\n",
  };
  const hash = (extra: Record<string, string> = {}) =>
    pluginCodeHash(plugin({ ...files, ...extra }).definitionsDir);

  it("is the same for two copies of the same plugin", () => {
    expect(hash()).toBe(hash());
    expect(hash()).toMatch(/^[0-9a-f]{64}$/);
  });

  it("ignores markdown and files that are not code", () => {
    const base = hash();
    expect(hash({ "agents/mixer/agent.md": agentMd("tags: [a]\n") })).toBe(
      base,
    );
    expect(
      hash({
        "plugin.md":
          "---\nid: audio\nname: A\nversion: 9\ndescription: d\n---\n",
      }),
    ).toBe(base);
    expect(hash({ "shared/skills/eq/NOTES.md": "changed\n" })).toBe(base);
    expect(hash({ "notes.txt": "x" })).toBe(base);
  });

  it.each([
    "shared/unused.ts",
    "shared/helper.mts",
    "lib/other.js",
    "lib/other.mjs",
    "agents/mixer/extra.ts",
    "notes/deep/er/still.ts",
  ])("changes with a code file nothing imports: %s", (file) => {
    const base = hash();
    const added = hash({ [file]: "export const a = 1;\n" });
    expect(added).not.toBe(base);
    expect(hash({ [file]: "export const a = 2;\n" })).not.toBe(added);
  });

  it("changes with a code file nobody imports being edited", () => {
    const base = hash();
    expect(hash({ "shared/unused.ts": "export const unused = 2;\n" })).not.toBe(
      base,
    );
  });

  it("changes with agent.ts, an imported shared file or an events.json", () => {
    const base = hash();
    expect(
      hash({
        "agents/coder/agent.ts": `${files["agents/coder/agent.ts"]}//\n`,
      }),
    ).not.toBe(base);
    expect(hash({ "shared/help.ts": "export const help = 2;\n" })).not.toBe(
      base,
    );
    expect(hash({ "agents/coder/events.json": '{"a":1}\n' })).not.toBe(base);
  });
});

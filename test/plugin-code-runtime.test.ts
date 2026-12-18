// A plugin's code is enforced at runtime (ADR 0154): the trusted code is copied
// to a snapshot under the server root, re-hashed, and imported from there with
// a resolve hook that refuses anything outside the snapshot except node:*. The
// static lexer is for early errors; these tests skip it (they call the loader
// that runs after it) so an input the lexer misses is still stopped.
import {
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { pathToFileURL } from "node:url";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { loadAllAgents } from "../src/adapters/definitions/agents.ts";
import { pluginCodeHash } from "../src/adapters/definitions/plugin-code.ts";
import {
  loadPluginAgentCode,
  snapshotPluginCode,
} from "../src/adapters/definitions/plugin-snapshot.ts";
import type { PluginRoot } from "../src/core/domain/plugin-root.ts";

const FIXTURE = join(import.meta.dirname, "fixtures", "plugins", "audio");
const tmp = mkdtempSync(join(tmpdir(), "plugin-runtime-"));
afterAll(() => rmSync(tmp, { recursive: true, force: true }));

let n = 0;
const OUTSIDE = "__pluginOutsideLoaded";
type Probe = Record<string, unknown>;
const probe = (): Probe => globalThis as unknown as Probe;
beforeEach(() => {
  probe()[OUTSIDE] = undefined;
});

function put(file: string, text: string): void {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, text);
}

const GOOD = "export default { tools: [] };\n";

/** A file outside every plugin that records that it ran. */
const SHARED_OUTSIDE = join(tmp, "shared-outside.cjs");
put(
  SHARED_OUTSIDE,
  `globalThis.${OUTSIDE} = "shared";\nmodule.exports = {};\n`,
);

/**
 * A plugin with an `agents/coder` made of `files`, trusted at its current
 * hash, and an `outside.ts` and `outside.cjs` at the server root that record
 * that they ran. The server root is a folder of its own.
 */
function setup(files: Record<string, string>) {
  const dir = join(tmp, `case-${n++}`);
  const repoDir = join(dir, "repo");
  const serverRoot = join(dir, "server");
  const definitionsDir = join(repoDir, ".agentbus");
  put(
    join(serverRoot, "outside.ts"),
    `(globalThis as Record<string, unknown>).${OUTSIDE} = "ts";\nexport const x = 1;\n`,
  );
  put(
    join(serverRoot, "outside.cjs"),
    `globalThis.${OUTSIDE} = "cjs";\nmodule.exports = { x: 1 };\n`,
  );
  for (const [path, text] of Object.entries(files)) {
    put(join(definitionsDir, path), text);
  }
  const root: PluginRoot = {
    definitionsDir,
    repoDir,
    serverRoot,
    trustedHash: pluginCodeHash(definitionsDir),
  };
  return {
    root,
    serverRoot,
    agentDir: join(definitionsDir, "agents", "coder"),
    outsideTs: join(serverRoot, "outside.ts"),
    outsideCjs: join(serverRoot, "outside.cjs"),
  };
}

const load = (c: ReturnType<typeof setup>) =>
  loadPluginAgentCode(c.root, "audio", c.agentDir);

/** From `agents/coder` of a snapshot (`<server>/data/plugin-code/audio/<hash>/...`) up to the server root. */
const UP_TO_SERVER = "../../../../../../";
const esc = (s: string) =>
  [...s]
    .map((c) => `\\u${c.charCodeAt(0).toString(16).padStart(4, "0")}`)
    .join("");

describe("the snapshot", () => {
  it("is under the server root's data/plugin-code, not in the plugin's repo", () => {
    const c = setup({ "agents/coder/agent.ts": GOOD });
    const snap = snapshotPluginCode(c.root, "audio");
    expect(snap).toBe(
      join(
        c.serverRoot,
        "data",
        "plugin-code",
        "audio",
        c.root.trustedHash as string,
      ),
    );
    expect(existsSync(join(snap, "agents", "coder", "agent.ts"))).toBe(true);
    expect(snap.startsWith(c.root.repoDir)).toBe(false);
    expect(existsSync(join(c.root.repoDir, "data"))).toBe(false);
  });

  it("holds the code files the hash pins and events.json, not markdown", () => {
    const c = setup({
      "agents/coder/agent.ts":
        'import { h } from "../../shared/h.ts";\nexport default { tools: [], h };\n',
      "agents/coder/agent.md": "---\nname: x\n---\n",
      "agents/coder/events.json": "{}\n",
      "shared/h.ts": "export const h = 1;\n",
      "shared/unused.mjs": "export const u = 1;\n",
      "shared/skills/eq/SKILL.md": "text\n",
    });
    const snap = snapshotPluginCode(c.root, "audio");
    const files = readdirSync(snap, { recursive: true, withFileTypes: true })
      .filter((e) => e.isFile())
      .map((e) => join(e.parentPath, e.name).slice(snap.length + 1))
      .sort();
    expect(files).toEqual([
      "agents/coder/agent.ts",
      "agents/coder/events.json",
      "shared/h.ts",
      "shared/unused.mjs",
    ]);
    expect(pluginCodeHash(snap)).toBe(c.root.trustedHash);
  });

  it("is a load error when the plugin's code is not the trusted code", () => {
    const c = setup({ "agents/coder/agent.ts": GOOD });
    writeFileSync(join(c.agentDir, "agent.ts"), `${GOOD}// edited\n`);
    expect(() => snapshotPluginCode(c.root, "audio")).toThrow(
      /changed|stale|trusted/,
    );
    expect(
      existsSync(
        join(
          c.serverRoot,
          "data",
          "plugin-code",
          "audio",
          c.root.trustedHash as string,
        ),
      ),
    ).toBe(false);
  });

  it("is a load error without a trusted hash", () => {
    const c = setup({ "agents/coder/agent.ts": GOOD });
    const { trustedHash: _, ...untrusted } = c.root;
    expect(() => snapshotPluginCode(untrusted, "audio")).toThrow(/trusted/);
  });

  it("is rebuilt when the cached copy no longer matches the trusted hash", () => {
    const c = setup({ "agents/coder/agent.ts": GOOD });
    const snap = snapshotPluginCode(c.root, "audio");
    writeFileSync(
      join(snap, "agents", "coder", "agent.ts"),
      "throw new Error('tampered');\n",
    );
    expect(snapshotPluginCode(c.root, "audio")).toBe(snap);
    expect(
      readFileSync(join(snap, "agents", "coder", "agent.ts"), "utf8"),
    ).toBe(GOOD);
  });

  it("loads the copy, so a file edited after the hash check does not reach the import", async () => {
    const c = setup({
      "agents/coder/agent.ts":
        'import { v } from "../../shared/v.ts";\nexport default { tools: [], v };\n',
      "shared/v.ts": "export const v = 'trusted';\n",
    });
    const snap = snapshotPluginCode(c.root, "audio");
    // The plugin's repo changes after the check and before the import.
    writeFileSync(
      join(c.root.definitionsDir, "shared", "v.ts"),
      "export const v = 'edited';\n",
    );
    writeFileSync(
      join(c.root.definitionsDir, "agents", "coder", "agent.ts"),
      "throw new Error('edited agent.ts ran');\n",
    );
    const { loadAgentCode } = await import(
      "../src/adapters/definitions/agent-code.ts"
    );
    await expect(
      loadAgentCode(join(snap, "agents", "coder")),
    ).resolves.toBeDefined();
    const mod = await import(
      /* @vite-ignore */ pathToFileURL(
        join(snap, "agents", "coder", "agent.ts"),
      ).href
    );
    expect(mod.default.v).toBe("trusted");
  });
});

describe("the import guard at runtime", () => {
  it("loads imports inside the snapshot and node:* built-ins", async () => {
    const c = setup({
      "agents/coder/agent.ts":
        'import { join } from "node:path";\nimport { help } from "../../shared/help.ts";\nexport default { tools: [], join, help };\n',
      "shared/help.ts": 'import "node:fs";\nexport const help = 1;\n',
    });
    const code = await load(c);
    expect(code.tools.size).toBe(0);
  });

  const oops = (c: ReturnType<typeof setup>) => c.outsideTs;
  const rel = `${UP_TO_SERVER}outside.ts`;

  // The inputs a regex or a first lexer let through, each reaching Node: the
  // guard refuses them whatever the static check does.
  it.each([
    [
      "an apostrophe in a comment between import and from",
      () =>
        `import { x /* the 'fast' path; (really) */ } from "${rel}";\nexport default { tools: [], x };\n`,
    ],
    [
      "dots escaped in the specifier",
      () =>
        `import { x } from "${esc("../").repeat(6)}outside.ts";\nexport default { tools: [], x };\n`,
    ],
    [
      "a comment inside import (",
      () =>
        `const m = await import /* c */ ("${rel}");\nexport default { tools: [], m };\n`,
    ],
    [
      "a re-export",
      () => `export * from "${rel}";\nexport default { tools: [] };\n`,
    ],
    [
      "an absolute path",
      (c: ReturnType<typeof setup>) =>
        `import { x } from "${oops(c)}";\nexport default { tools: [], x };\n`,
    ],
    [
      "a file: URL",
      (c: ReturnType<typeof setup>) =>
        `import { x } from "${pathToFileURL(oops(c)).href}";\nexport default { tools: [], x };\n`,
    ],
    [
      "a data: URL",
      () =>
        'import { x } from "data:text/javascript,export const x = 1";\nexport default { tools: [], x };\n',
    ],
    [
      "a bare package",
      () => 'import yaml from "yaml";\nexport default { tools: [], yaml };\n',
    ],
    [
      "a bare built-in name",
      () => 'import fs from "fs";\nexport default { tools: [], fs };\n',
    ],
    [
      "an import of the plugin repo's own file outside .agentbus",
      (c: ReturnType<typeof setup>) =>
        `import { x } from "${join(c.root.repoDir, "outside.ts")}";\nexport default { tools: [], x };\n`,
    ],
    // A construct the static lexer cannot see: createRequire reached by a
    // computed name, then a require of a file outside. The lexer finds no
    // createRequire or require( here; only the runtime hook sees the require.
    [
      "a require of a file outside through a computed createRequire",
      (c: ReturnType<typeof setup>) =>
        `import * as M from "node:module";\nconst r = (M as Record<string, any>)["create" + "Require"](import.meta.url);\nconst x = r("${c.outsideCjs}");\nexport default { tools: [], x };\n`,
    ],
  ])(
    "refuses %s, and the outside file does not run",
    async (_label, source) => {
      const c = setup({
        "agents/coder/agent.ts": "export default { tools: [] };\n",
      });
      put(
        join(c.root.repoDir, "outside.ts"),
        `globalThis.${OUTSIDE} = "repo";\nexport const x = 1;\n`,
      );
      put(
        join(c.root.definitionsDir, "agents", "coder", "agent.ts"),
        source(c),
      );
      const trusted = {
        ...c.root,
        trustedHash: pluginCodeHash(c.root.definitionsDir),
      };
      await expect(
        loadPluginAgentCode(trusted, "audio", c.agentDir),
      ).rejects.toThrow(/refused import/);
      expect(probe()[OUTSIDE]).toBeUndefined();
    },
  );

  it("leaves imports outside a snapshot alone", async () => {
    const mod = await import("../src/adapters/definitions/plugin-code.ts");
    expect(typeof mod.pluginCodeHash).toBe("function");
  });
});

describe("a plugin agent that loads with code", () => {
  function plugin(files: Record<string, string>) {
    const dir = join(tmp, `full-${n++}`);
    const repoDir = join(dir, "repo");
    cpSync(FIXTURE, repoDir, { recursive: true });
    for (const [path, text] of Object.entries(files)) {
      put(join(repoDir, ".agentbus", path), text);
    }
    const definitionsDir = join(repoDir, ".agentbus");
    const root: PluginRoot = {
      definitionsDir,
      repoDir,
      serverRoot: join(dir, "server"),
      trustedHash: pluginCodeHash(definitionsDir),
    };
    const core = join(dir, "core", "agents");
    put(
      join(core, "base", "agent.md"),
      "---\nname: Base\ndescription: d\nrunner: claude-sdk\nmodel: sonnet\nworkspace: .\ncan_message: []\n---\nBase.\n",
    );
    return { root, core };
  }
  const CODER =
    "---\nname: C\ndescription: d\nrunner: code\ncan_message: []\n---\nBody.\n";

  it("imports agent.ts from the snapshot under the server root", async () => {
    const { root, core } = plugin({
      "agents/coder/agent.md": CODER,
      "agents/coder/agent.ts":
        "export default { tools: [], marker: 'snap' };\n",
    });
    const agent = loadAllAgents(core, [root]).find(
      (a) => a.id === "audio.coder",
    );
    expect(agent).toBeDefined();
    await agent?.loadWithCode();
    const snap = join(
      root.serverRoot,
      "data",
      "plugin-code",
      "audio",
      root.trustedHash as string,
    );
    expect(existsSync(join(snap, "agents", "coder", "agent.ts"))).toBe(true);
    expect(existsSync(join(root.repoDir, "data"))).toBe(false);
  });

  it("makes a refused import that the lexer cannot see that agent's load error only", async () => {
    const { root, core } = plugin({
      "agents/coder/agent.md": CODER,
      "agents/coder/agent.ts": `import * as M from "node:module";\nconst r = (M as Record<string, any>)["create" + "Require"](import.meta.url);\nconst x = r("${SHARED_OUTSIDE}");\nexport default { tools: [], x };\n`,
    });
    const agents = loadAllAgents(core, [root]);
    const coder = agents.find((a) => a.id === "audio.coder");
    const mixer = agents.find((a) => a.id === "audio.mixer");
    expect(() => coder?.load()).not.toThrow(); // the lexer sees nothing wrong
    await expect(coder?.loadWithCode()).rejects.toThrow(
      /coder[/\\]agent\.ts.*refused import/s,
    );
    expect(probe()[OUTSIDE]).toBeUndefined();
    expect(() => mixer?.load()).not.toThrow();
    await expect(mixer?.loadWithCode()).resolves.toBeDefined();
    expect(() => agents.find((a) => a.id === "base")?.load()).not.toThrow();
  });
});

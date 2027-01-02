// Core's definition folders moved from the repo root to `agentbus/`: the CLI's
// defaults follow, and rule files are named by their path in the repo.
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterAll, describe, expect, it } from "vitest";
import { parse } from "../src/adapters/in/cli/arguments.ts";
import { PrologEngine } from "../src/adapters/out/swipl/engine.ts";
import { PrologRuleReader } from "../src/adapters/out/swipl/prolog-rule.reader.ts";
import { PrologRules } from "../src/adapters/out/swipl/rules.ts";
import { main } from "../src/main/cli-main.ts";

const REPO_RULES = join(import.meta.dirname, "..", "agentbus", "rules");

const engine = await PrologEngine.start();

const temps: string[] = [];
afterAll(() => {
  for (const dir of temps) rmSync(dir, { recursive: true, force: true });
});

const temp = () => {
  const dir = mkdtempSync(join(tmpdir(), "folder-move-"));
  temps.push(dir);
  return dir;
};

const write = (file: string, text: string) => {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, text);
};

async function cli(argv: string[]) {
  const out: string[] = [];
  const err: string[] = [];
  const code = await main(argv, {
    out: (l) => out.push(l),
    err: (l) => err.push(l),
  });
  return { code, out, err: err.join("\n") };
}

/**
 * `serve` with `--agents <agents>` on a port that is already taken, so that a
 * serve that does not refuse ends at listen instead of running on in the test.
 */
async function serve(root: string, agents: string) {
  const taken = createServer();
  await new Promise<void>((done) => taken.listen(0, "127.0.0.1", done));
  const { port } = taken.address() as { port: number };
  try {
    return await cli([
      "serve",
      "--agents",
      agents,
      "--db",
      join(root, "x.db"),
      "--memory",
      join(root, "memory"),
      "--port",
      String(port),
    ]);
  } finally {
    taken.close();
  }
}

describe("the default agents folder", () => {
  it("is agentbus/agents", () => {
    expect(parse([]).values.agents).toBe("agentbus/agents");
  });
});

describe("an agents folder that does not exist", () => {
  it("makes serve refuse and point an old `agents` path to agentbus/agents", async () => {
    const root = temp();
    const missing = join(root, "agents");
    const r = await serve(root, missing);
    expect(r.code).not.toBe(0);
    expect(r.out.join("\n")).not.toContain("serving on");
    expect(r.err).toContain(missing);
    expect(r.err).toContain("agentbus/agents");
  });

  it("makes serve refuse a folder of another name without suggesting agentbus/agents", async () => {
    const root = temp();
    const missing = join(root, "crew");
    const r = await serve(root, missing);
    expect(r.code).not.toBe(0);
    expect(r.out.join("\n")).not.toContain("serving on");
    expect(r.err).toContain(missing);
    expect(r.err).not.toContain("agentbus/agents");
  });

  it("makes run --once refuse", async () => {
    const root = temp();
    const missing = join(root, "agents");
    const r = await cli([
      "run",
      "--once",
      "--agents",
      missing,
      "--db",
      join(root, "x.db"),
      "--memory",
      join(root, "memory"),
    ]);
    expect(r.code).not.toBe(0);
    expect(r.err).toContain(missing);
  });
});

describe("the default models file", () => {
  const models = async (config?: object) => {
    const root = temp();
    const defs = join(root, "p", "agentbus");
    mkdirSync(join(defs, "agents"), { recursive: true });
    if (config) {
      write(join(defs, "config", "models.json"), JSON.stringify(config));
    }
    return cli([
      "models",
      "--agents",
      join(defs, "agents"),
      "--db",
      join(root, "x.db"),
    ]);
  };

  it("is config/models.json next to the agents folder", async () => {
    const r = await models({
      providers: { fake: { baseURL: "http://127.0.0.1:1" } },
      models: { "only-in-this-project": { provider: "fake", model: "m" } },
    });
    expect(r.err).toBe("");
    expect(r.code).toBe(0);
    expect(r.out).toContain("  only-in-this-project  fake/m");
  });

  it("falls back to the repo's agentbus/config/models.json when the project has none", async () => {
    const r = await models();
    expect(r.err).toBe("");
    expect(r.code).toBe(0);
    expect(r.out.join("\n")).toContain("  groq-oss  groq/openai/gpt-oss-120b");
  });
});

/** The repo's rules and one agent with a rule of its own, under `defs`. */
function loaded(defs: string) {
  cpSync(REPO_RULES, join(defs, "rules"), { recursive: true });
  write(
    join(defs, "agents", "a", "rules", "x.pl"),
    "restrict(_, deny, 'mine/0') :- fail.\n",
  );
  const rules = new PrologRules(
    engine,
    join(defs, "rules"),
    join(defs, "agents"),
  );
  rules.load();
  return rules;
}

const inAgentbus = () => loaded(join(temp(), "p", "agentbus"));
const outsideAgentbus = () => loaded(join(temp(), "q"));

const ref = (file: string) => ({
  file,
  line: 1,
  pred: "p/1",
  index: 1,
  origin: "core" as const,
});

describe("rule paths with the rules in agentbus/rules", () => {
  it("names the files of the version by their path under agentbus/", () => {
    const files = Object.keys(inAgentbus().version().files);
    expect(files).toContain("agentbus/rules/core/gate.pl");
    expect(files).toContain("agentbus/agents/a/rules/x.pl");
    expect(files.filter((f) => !/^agentbus\/(rules|agents)\//.test(f))).toEqual(
      [],
    );
  });

  it("gives the rule reader's entities, files and clauses the same paths", () => {
    const reader = new PrologRuleReader(inAgentbus(), () => []);
    const entities = reader.entities().map((s) => reader.entity(s.id));
    expect(entities.map((e) => e?.id)).toEqual(
      expect.arrayContaining(["core", "lib", "agent:a"]),
    );
    const files = entities.flatMap((e) => e?.files ?? []);
    const refs = entities.flatMap((e) => e?.clauses.map((c) => c.ref) ?? []);
    const paths = [...files.map((f) => f.path), ...refs.map((r) => r.file)];
    expect(paths.filter((p) => !/^agentbus\/(rules|agents)\//.test(p))).toEqual(
      [],
    );
    expect(files.filter((f) => f.loadError)).toEqual([]);
    const own = reader.entity("agent:a");
    expect(own?.files.map((f) => f.path)).toEqual([
      "agentbus/agents/a/rules/x.pl",
    ]);
    expect(own?.clauses.map((c) => c.ref.file)).toEqual([
      "agentbus/agents/a/rules/x.pl",
    ]);
  });

  it("relocates a clause ref to its path under agentbus/, once", () => {
    const rules = inAgentbus();
    for (const file of ["rules/core/gate.pl", "agents/a/rules/x.pl"]) {
      const once = rules.relocate(ref(file));
      expect(once).toEqual(ref(`agentbus/${file}`));
      expect(rules.relocate(once)).toEqual(once);
    }
  });

  it("keeps the version hash of the same files laid out without agentbus/", () => {
    const plain = outsideAgentbus().version().hash;
    expect(inAgentbus().version().hash).toBe(plain);
  });
});

describe("rule paths with the rules outside agentbus/", () => {
  it("stay rules/... and agents/<id>/rules/...", () => {
    const rules = outsideAgentbus();
    const files = Object.keys(rules.version().files);
    expect(files).toContain("rules/core/gate.pl");
    expect(files).toContain("agents/a/rules/x.pl");
    expect(files.filter((f) => f.startsWith("agentbus/"))).toEqual([]);
    const file = "rules/core/gate.pl";
    expect(rules.relocate(ref(file))).toEqual(ref(file));
  });
});

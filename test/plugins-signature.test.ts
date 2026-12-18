// The rules signature (ADR 0154, decision 5): the registry's modification time
// and the rule-bearing files of the enabled plugins (plugin.md, agent.md,
// team.md and any .pl) join it, so the gate re-consults when they change.
// A stub engine counts the consults; no Prolog runs.
import {
  mkdirSync,
  mkdtempSync,
  rmSync,
  utimesSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { PrologEngine } from "../src/adapters/swipl/engine.ts";
import { PrologRules } from "../src/adapters/swipl/rules.ts";
import { pluginRepo, tempHome } from "./plugins-repo.ts";

let root: string;
let home: string;
let dropHome: () => void;
let consult: ReturnType<typeof vi.fn>;
let rules: PrologRules;
let step = 0;

const registryFile = () => join(root, "data", "plugins.json");

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "plugins-sig-"));
  mkdirSync(join(root, "rules", "core"), { recursive: true });
  writeFileSync(join(root, "rules", "core", "base.pl"), "a.\n");
  ({ home, drop: dropHome } = tempHome());
  consult = vi.fn();
  rules = new PrologRules(
    { consult } as unknown as PrologEngine,
    join(root, "rules"),
  );
  step = 0;
});
afterEach(() => {
  dropHome();
  rmSync(root, { recursive: true, force: true });
});

/** Writes the registry with the given plugins and gives it a new mtime. */
function writeRegistry(
  plugins: { id: string; path: string; enabled: boolean }[],
) {
  mkdirSync(join(root, "data"), { recursive: true });
  const rows = plugins.map((p) => ({
    ...p,
    trusted_hash: "",
    workspaces: [p.path],
    added_at: "2026-12-18T10:00:00.000Z",
  }));
  writeFileSync(registryFile(), JSON.stringify({ plugins: rows }));
  touch(registryFile());
}

/** A modification time no earlier write shares (a fast test writes within one tick). */
function touch(file: string) {
  step += 1;
  const at = new Date(1_800_000_000_000 + step * 10_000);
  utimesSync(file, at, at);
}

/** Loads and says whether the rules were consulted again. */
function reloads(): boolean {
  const before = consult.mock.calls.length;
  rules.load();
  return consult.mock.calls.length > before;
}

describe("the rules signature with plugins", () => {
  it("consults once, then not while nothing changed", () => {
    expect(reloads()).toBe(true);
    expect(reloads()).toBe(false);
  });

  it("with no registry file behaves as before", () => {
    expect(reloads()).toBe(true);
    expect(reloads()).toBe(false);
  });

  it("a changed registry (its mtime) changes the signature", () => {
    writeRegistry([]);
    reloads();
    expect(reloads()).toBe(false);
    touch(registryFile());
    expect(reloads()).toBe(true);
    expect(reloads()).toBe(false);
  });

  it("a registry that appears or goes away changes it", () => {
    reloads();
    writeRegistry([]);
    expect(reloads()).toBe(true);
    rmSync(registryFile());
    expect(reloads()).toBe(true);
  });

  it("a rule-bearing file of an enabled plugin changes it", () => {
    const dir = pluginRepo(home);
    writeRegistry([{ id: "audio", path: dir, enabled: true }]);
    reloads();
    expect(reloads()).toBe(false);
    for (const rel of [
      "plugin.md",
      "agents/mixer/agent.md",
      "teams/dev/team.md",
    ]) {
      touch(join(dir, ".agentbus", rel));
      expect(reloads(), rel).toBe(true);
      expect(reloads(), rel).toBe(false);
    }
  });

  it("a .pl file in an enabled plugin changes it, so the loader can refuse it", () => {
    const dir = pluginRepo(home);
    writeRegistry([{ id: "audio", path: dir, enabled: true }]);
    reloads();
    mkdirSync(join(dir, ".agentbus", "agents", "mixer", "rules"), {
      recursive: true,
    });
    writeFileSync(
      join(dir, ".agentbus", "agents", "mixer", "rules", "x.pl"),
      "x.\n",
    );
    expect(reloads()).toBe(true);
  });

  it("a markdown file that bears no rules does not", () => {
    const dir = pluginRepo(home);
    writeRegistry([{ id: "audio", path: dir, enabled: true }]);
    reloads();
    touch(join(dir, ".agentbus", "agents", "mixer", "SOUL.md"));
    touch(join(dir, ".agentbus", "workflows", "change", "WORKFLOW.md"));
    expect(reloads()).toBe(false);
  });

  it("a disabled plugin's files do not", () => {
    const dir = pluginRepo(home);
    writeRegistry([{ id: "audio", path: dir, enabled: false }]);
    reloads();
    touch(join(dir, ".agentbus", "agents", "mixer", "agent.md"));
    expect(reloads()).toBe(false);
  });

  it("a plugin whose repo went away still loads", () => {
    const dir = pluginRepo(home);
    writeRegistry([{ id: "audio", path: dir, enabled: true }]);
    reloads();
    rmSync(dir, { recursive: true, force: true });
    expect(() => rules.load()).not.toThrow();
  });

  it("a registry that is not valid JSON does not throw from load", () => {
    reloads();
    mkdirSync(join(root, "data"), { recursive: true });
    writeFileSync(registryFile(), "{ nope");
    expect(() => rules.load()).not.toThrow();
  });
});

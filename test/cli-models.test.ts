import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { main } from "../src/main/cli-main.ts";

let root: string;

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "cli-models-"));
  writeFileSync(
    join(root, "models.json"),
    JSON.stringify({
      providers: { fake: { baseURL: "http://127.0.0.1:1" } },
      models: { m: { provider: "fake", model: "m" } },
    }),
  );
});

afterEach(() => rmSync(root, { recursive: true, force: true }));

function agent(id: string, frontmatter: string) {
  mkdirSync(join(root, "agents", id), { recursive: true });
  writeFileSync(
    join(root, "agents", id, "agent.md"),
    `---\n${frontmatter}\n---\nYou are ${id}.\n`,
  );
}

async function models() {
  const out: string[] = [];
  const code = await main(
    [
      "models",
      "--db",
      join(root, "agents.db"),
      "--agents",
      join(root, "agents"),
      "--models",
      join(root, "models.json"),
    ],
    { out: (l) => out.push(l), err: () => {} },
  );
  return { code, out };
}

describe("cli models", () => {
  it("says so when no agent uses a provider route", async () => {
    agent("claude", "route: claude-code\nworkspace: repo");
    const r = await models();
    expect(r.code).toBe(0);
    expect(r.out).toContain("agents: none use a provider route");
    expect(r.out).not.toContain("agents:");
  });

  it("lists the agents that do", async () => {
    agent("native", "model: m");
    const r = await models();
    expect(r.out).toContain("agents:");
    expect(r.out.join("\n")).toContain("  native  m  (fixed)");
  });
});

// ui-designer's browser opens a mockup in its own worktree, or localhost, and no
// other file.
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { loadSpecs } from "../src/adapters/definitions/agents.ts";
import { prolog } from "./prolog.ts";

const agentsDir = join(import.meta.dirname, "..", "agents");
const spec = loadSpecs(agentsDir).find((s) => s.id === "ui-designer");
const { gate } = prolog(agentsDir);

const W = "/srv/app/data/worktrees/w";

const decide = async (url: string) => {
  if (!spec) throw new Error("no ui-designer");
  const r = await gate({
    agent: "ui-designer",
    spec,
    action: {
      kind: "tool",
      tool: "mcp__browser__browser_navigate",
      input: { url },
    },
    workdir: W,
    thread: { id: "task:t_1", hops: 0, turns: 0 },
  });
  return r.decision;
};

describe("ui-designer's browser", () => {
  it.each([
    ["a mockup in the worktree", `file://${W}/runs/t1/mockup.html`],
    ["localhost", "http://localhost:3000/"],
  ])("opens %s", async (_name, url) => {
    expect(await decide(url)).not.toBe("deny");
  });

  it.each([
    ["a file named before ?", "file:///srv/app/.env?/runs/x.html"],
    ["a file named before #", "file:///srv/app/.env#/runs/x.html"],
    ["a mockup with a query", `file://${W}/runs/t1/a.html?x`],
    ["a mockup with a fragment", `file://${W}/runs/t1/a.html#x`],
    ["runs/ outside the project", "file:///etc/runs/a.html"],
    [
      "another worktree's mockup",
      "file:///srv/app/data/worktrees/other/runs/a.html",
    ],
    ["a runs/ folder deeper in the worktree", `file://${W}/src/runs/a.html`],
    ["a file that is not HTML", `file://${W}/runs/t1/a.txt`],
    ["dot-dot hidden by tabs", `file://${W}/runs/.\t./.\t./x.html`],
    ["dot-dot behind a backslash", `file://${W}/runs/..\\x.html`],
  ])("does not open %s", async (_name, url) => {
    expect(await decide(url)).toBe("deny");
  });
});

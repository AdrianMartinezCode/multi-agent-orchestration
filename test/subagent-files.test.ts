import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { sdkOptions } from "../src/adapters/out/claude/sdk-options.ts";
import { FsAgentFolderReader as Agent } from "../src/adapters/out/definitions/fs-agent-folder.reader.ts";
import { parseSubagent } from "../src/adapters/out/definitions/subagents.ts";
import type { OpenTurn } from "../src/core/engine/open-turn.ts";
import { AGENTS } from "./definitions.ts";

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), "subagents-test-"));
});
afterEach(() => rmSync(dir, { recursive: true, force: true }));

const WORKER = `---
name: research-worker
description: Researches one sub-question.
tools: WebSearch, WebFetch, Read, Write
model: sonnet
maxTurns: 25
---
You research ONE sub-question.
`;

function writeAgent(frontmatter: string, files: Record<string, string> = {}) {
  mkdirSync(join(dir, "subagents"), { recursive: true });
  writeFileSync(
    join(dir, "agent.md"),
    `---\nroute: claude-code\nworkspace: repo\n${frontmatter}\n---\nLead.\n`,
  );
  for (const [name, text] of Object.entries(files)) {
    writeFileSync(join(dir, "subagents", `${name}.md`), text);
  }
  return new Agent({ dir });
}

describe("subagent files (ADR 0069)", () => {
  it("reads Claude Code's subagent format", () => {
    expect(parseSubagent(WORKER, "w.md", "research-worker")).toEqual({
      name: "research-worker",
      description: "Researches one sub-question.",
      prompt: "You research ONE sub-question.",
      tools: ["WebSearch", "WebFetch", "Read", "Write"],
      model: "sonnet",
      maxTurns: 25,
    });
  });

  it("refuses a file whose name or description is wrong", () => {
    expect(() => parseSubagent(WORKER, "w.md", "other")).toThrow(
      /must be 'other'/,
    );
    expect(() => parseSubagent("---\nname: x\n---\nP.\n", "x.md", "x")).toThrow(
      /description/,
    );
  });

  it("loads the listed subagents with the agent; a list implies subagents: true", () => {
    const spec = writeAgent("runner: sdk\nsubagents: [research-worker]", {
      "research-worker": WORKER,
    }).load();
    expect(spec.subagents).toBe(true);
    expect(spec.subagentDefs?.map((d) => d.name)).toEqual(["research-worker"]);
  });

  it("needs runner: claude-sdk and an existing file for each name", () => {
    expect(() =>
      writeAgent("subagents: [research-worker]", {
        "research-worker": WORKER,
      }).load(),
    ).toThrow(/named subagents need runner: claude-sdk/);
    expect(() => writeAgent("runner: sdk\nsubagents: [ghost]").load()).toThrow(
      /no file subagents\/ghost.md/,
    );
  });

  it("passes them to the SDK as agents", () => {
    const spec = writeAgent("runner: sdk\nsubagents: [research-worker]", {
      "research-worker": WORKER,
    }).load();
    const opts = sdkOptions({
      spec,
      system: "s",
      session: null,
      port: 1,
      turn: { workdir: "/w", token: "t" } as OpenTurn,
      hook: async () => ({}),
      abortController: new AbortController(),
      env: {},
    });
    expect(opts.agents).toEqual({
      "research-worker": {
        description: "Researches one sub-question.",
        prompt: "You research ONE sub-question.",
        background: false,
        tools: ["WebSearch", "WebFetch", "Read", "Write"],
        model: "sonnet",
        maxTurns: 25,
      },
    });
  });

  it("the repo's researcher loads with its two workers", () => {
    const spec = new Agent({
      dir: join(AGENTS, "researcher"),
    }).load();
    expect(spec).toMatchObject({
      runner: "claude-sdk",
      web: true,
      kind: "instantiated",
      acceptsTasksFrom: ["*"],
      maxBudgetUsd: 3,
      maxConcurrentTasks: 2,
    });
    expect(spec.subagentDefs?.map((d) => [d.name, d.model])).toEqual([
      ["research-worker", "sonnet"],
      ["citation-checker", "haiku"],
    ]);
    expect(spec.skills?.map((s) => s.name)).toEqual([
      "research-method",
      "report-format",
      "source-quality",
      "shared:reporting-behaviour",
    ]);
    expect(
      spec.subagentDefs?.find((d) => d.name === "research-worker")?.skills,
    ).toEqual(["source-quality"]);
  });
});

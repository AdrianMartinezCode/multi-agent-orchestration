// The page reads workflows from GET /api/workflows and GET /api/workflows/:name:
// the same listing as `cli workflows --json`, minus folders, plus a detail with
// the body and the root-level steps in router order (ADR 0108).
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import type { Hono } from "hono";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../src/adapters/http/app.ts";
import { SqliteStore } from "../src/adapters/sqlite/sqlite-store.ts";
import { systemIds } from "../src/adapters/system/ids.ts";
import { systemClock } from "./clock.ts";
import { prolog } from "./prolog.ts";

const TOKEN = "test-token";
const BASE = "http://127.0.0.1:7777";
const auth = { authorization: `Bearer ${TOKEN}` };

let root: string;
let store: SqliteStore;
let app: Hono;

const write = (path: string, text: string) => {
  mkdirSync(join(path, ".."), { recursive: true });
  writeFileSync(path, text);
};

const agent = (at: string, id: string, extra = "") =>
  write(
    join(at, "agents", id, "agent.md"),
    `---\nmodel: default\n${extra}---\nPrompt.\n`,
  );

/** `workflows/<name>/WORKFLOW.md` under `base`. */
const workflow = (base: string, name: string) =>
  write(
    join(base, name, "WORKFLOW.md"),
    `---\nname: ${name}\ndescription: ${name} workflow\n---\nBody of ${name}.\n`,
  );

const file = (path: string, name: string, title: string, extra = "") =>
  write(
    path,
    `---\nname: ${name}\ndescription: ${title}\n${extra}---\nText of ${name}.\n`,
  );

const appFor = (dir: string): Hono => {
  const agentsDir = join(dir, "agents");
  return createApp({
    ids: systemIds,
    clock: systemClock,
    store,
    agentsDir,
    token: TOKEN,
    port: 7777,
    ...prolog(agentsDir),
  });
};

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "workflows-route-"));
  store = new SqliteStore(join(root, "agents.db"));
  agent(root, "lead");
  agent(root, "builder", "workflows: [dev-change, ghost]\n");
  agent(root, "reviewer");
  write(
    join(root, "teams", "dev", "team.md"),
    "---\nname: Software development\ndescription: Builds things\nlead: lead\nmembers: [builder, reviewer]\nworkflows: [dev-change]\n---\nCharter.\n",
  );

  const shared = join(root, "workflows");
  const dev = join(shared, "dev-change");
  workflow(shared, "dev-change");
  file(
    join(dev, "spec.md"),
    "spec",
    "Write the spec",
    "agent: lead\norder: 1\nnext: [build]\n",
  );
  file(
    join(dev, "build.md"),
    "build",
    "Build it",
    "agent: builder\norder: 2\nnext: [review]\n",
  );
  file(
    join(dev, "review.md"),
    "review",
    "Review the branch",
    "agent: reviewer\norder: 3\nnext: [fix, finish]\n",
  );
  file(
    join(dev, "fix.md"),
    "fix",
    "Fix the findings",
    "agent: builder\norder: 4\nnext: [review]\n",
  );
  file(join(dev, "finish.md"), "finish", "Report", "order: 5\ngate: human\n");
  file(join(dev, "protocols", "retry.md"), "retry", "Retry once");
  workflow(dev, "hotfix");
  file(join(dev, "hotfix", "patch.md"), "patch", "Patch it");

  workflow(shared, "broken");
  file(join(shared, "broken", "oops.md"), "other", "Name does not match");

  workflow(join(root, "agents", "builder", "workflows"), "mine");

  app = appFor(root);
});

afterEach(() => {
  store.close();
  rmSync(root, { recursive: true, force: true });
});

const get = (path: string) => app.request(`${BASE}${path}`, { headers: auth });

type Row = Record<string, unknown> & { name: string; errors: string[] };
type Listing = {
  workflows: Row[];
  errors: { file: string; message: string }[];
  unresolved: { by: string; name: string }[];
};
type Detail = Row & {
  dir: string;
  body: string;
  steps: Record<string, unknown>[];
  runs: Record<string, unknown>[];
};

const listing = async () =>
  (await (await get("/api/workflows")).json()) as Listing;
const detail = async (name: string) =>
  (await (await get(`/api/workflows/${name}`)).json()) as Detail;

describe("GET /api/workflows", () => {
  it("lists shared workflows first, then owned ones, in the CLI order", async () => {
    const res = await get("/api/workflows");
    expect(res.status).toBe(200);
    const { workflows } = await listing();
    expect(workflows.map((w) => w.name)).toEqual([
      "broken",
      "dev-change",
      "mine",
    ]);
  });

  it("gives a row its owner, description, counts and attachments without a dir", async () => {
    const { workflows } = await listing();
    expect(workflows.find((w) => w.name === "dev-change")).toStrictEqual({
      name: "dev-change",
      owner: "shared",
      description: "dev-change workflow",
      kind: "sequence",
      files: 6,
      subWorkflows: 1,
      attachedBy: ["agent:builder", "team:dev"],
      errors: [],
      runs: 0,
      running: 0,
    });
  });

  it("names the owner of an agent-owned workflow", async () => {
    const { workflows } = await listing();
    expect(workflows.find((w) => w.name === "mine")).toStrictEqual({
      name: "mine",
      owner: "agent",
      ownerId: "builder",
      description: "mine workflow",
      kind: "sequence",
      files: 0,
      subWorkflows: 0,
      attachedBy: [],
      errors: [],
      runs: 0,
      running: 0,
    });
  });

  it("reports a workflow that fails to load with zero counts and its error", async () => {
    const { workflows, errors } = await listing();
    const row = workflows.find((w) => w.name === "broken");
    expect(row).toStrictEqual({
      name: "broken",
      owner: "shared",
      files: 0,
      subWorkflows: 0,
      attachedBy: [],
      errors: [errors[0]?.message],
      runs: 0,
      running: 0,
    });
    expect(row?.errors).toHaveLength(1);
    expect(errors).toHaveLength(1);
    expect(errors[0]?.file).toContain("oops.md");
  });

  it("reports an attached name that resolves nowhere", async () => {
    expect((await listing()).unresolved).toStrictEqual([
      { by: "agent:builder", name: "ghost" },
    ]);
  });

  it("answers with empty lists when there is no workflows folder", async () => {
    const bare = mkdtempSync(join(tmpdir(), "workflows-route-bare-"));
    try {
      agent(bare, "solo");
      const res = await appFor(bare).request(`${BASE}/api/workflows`, {
        headers: auth,
      });
      expect(res.status).toBe(200);
      expect(await res.json()).toStrictEqual({
        workflows: [],
        errors: [],
        unresolved: [],
      });
    } finally {
      rmSync(bare, { recursive: true, force: true });
    }
  });
});

describe("GET /api/workflows/:name", () => {
  it("adds the folder, the body without frontmatter and the steps to the row", async () => {
    const res = await get("/api/workflows/dev-change");
    expect(res.status).toBe(200);
    const body = (await res.json()) as Detail;
    const { workflows } = await listing();
    const { dir, body: text, steps, runs, ...row } = body;
    expect(runs).toStrictEqual([]);
    // The detail's `runs` is the list itself, so it has no counts.
    const {
      runs: count,
      running,
      ...listed
    } = workflows.find((w) => w.name === "dev-change") as Row;
    expect([count, running]).toStrictEqual([0, 0]);
    expect(row).toStrictEqual(listed);
    expect(dir).toBe(join(root, "workflows", "dev-change"));
    expect(text).toContain("Body of dev-change.");
    expect(text).not.toContain("---");
    expect(steps).toHaveLength(5);
  });

  it("lists the root files as steps in router order, leaving out groups and sub-workflows", async () => {
    const { steps } = await detail("dev-change");
    expect(steps.map((s) => s.id)).toEqual([
      "spec",
      "build",
      "review",
      "fix",
      "finish",
    ]);
    expect(steps[2]).toStrictEqual({
      id: "review",
      order: 3,
      title: "Review the branch",
      agent: "reviewer",
      next: ["fix", "finish"],
    });
    expect(steps[3]).toStrictEqual({
      id: "fix",
      order: 4,
      title: "Fix the findings",
      agent: "builder",
      next: ["review"],
    });
  });

  it("leaves unset step keys out and marks a human gate", async () => {
    const { steps } = await detail("dev-change");
    expect(steps[4]).toStrictEqual({
      id: "finish",
      order: 5,
      title: "Report",
      gate: "human",
    });
  });

  it("puts a step with no order after the ordered ones, then by name", async () => {
    file(join(root, "workflows", "dev-change", "zeta.md"), "zeta", "Loose end");
    file(
      join(root, "workflows", "dev-change", "alpha.md"),
      "alpha",
      "Loose start",
    );
    const { steps } = await detail("dev-change");
    expect(steps.map((s) => s.id)).toEqual([
      "spec",
      "build",
      "review",
      "fix",
      "finish",
      "alpha",
      "zeta",
    ]);
    expect(steps[5]).toStrictEqual({ id: "alpha", title: "Loose start" });
  });

  it("answers a broken workflow with its errors, no steps and an empty body", async () => {
    const res = await get("/api/workflows/broken");
    expect(res.status).toBe(200);
    const body = (await res.json()) as Detail;
    expect(body.name).toBe("broken");
    expect(body.errors.length).toBeGreaterThan(0);
    expect(body.steps).toStrictEqual([]);
    expect(body.body).toBe("");
  });

  it("gives a workflow with no root files an empty step list", async () => {
    const runbook = join(root, "workflows", "runbook");
    workflow(join(root, "workflows"), "runbook");
    file(join(runbook, "checks", "a.md"), "a", "Check A");
    const res = await get("/api/workflows/runbook");
    expect(res.status).toBe(200);
    const body = (await res.json()) as Detail;
    expect(body.files).toBe(1);
    expect(body.steps).toStrictEqual([]);
  });

  it("answers 404 for a name no workflow has", async () => {
    const res = await get("/api/workflows/nope");
    expect(res.status).toBe(404);
    expect(await res.json()).toStrictEqual({ error: "no workflow 'nope'" });
  });
});

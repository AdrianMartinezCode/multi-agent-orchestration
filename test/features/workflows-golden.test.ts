// Records how workflows (ADR 0108, 0120, 0122) reach agents and the human
// today, before read_workflow, the `## Workflows` block, `pnpm cli workflows`
// and /api/workflows move into a feature module (ADR 0135). GOLDEN_RECORD=1
// rewrites test/features/workflows-golden.json (then run pnpm format);
// otherwise any difference fails. Every entry point is reached through what
// stays: runTool, Agent.load, systemMessage, agentToolSpecs, the CLI's main()
// and the HTTP app.
import { cpSync, mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { Hono } from "hono";
import { afterEach, beforeEach, describe, it } from "vitest";
import { main, usage } from "../../src/adapters/cli/main.ts";
import { FsAgent as Agent } from "../../src/adapters/definitions/agents.ts";
import { createApp } from "../../src/adapters/http/app.ts";
import { systemIds } from "../../src/adapters/system/ids.ts";
import { runTool } from "../../src/core/app/act.ts";
import { systemMessage } from "../../src/core/app/context.ts";
import { agentToolSpecs } from "../../src/core/app/tools.ts";
import { withTurnContext } from "../../src/features/context.ts";
import type { GateInput } from "../../src/ports/gate.ts";
import { ALLOW, World } from "../chain/world.ts";
import { systemClock } from "../clock.ts";
import { prolog } from "../prolog.ts";
import { golden, Masker } from "./golden.ts";

const BASE = "http://127.0.0.1:7777";
const FIXTURES = join(import.meta.dirname, "..", "fixtures", "workflows");
const check = golden(join(import.meta.dirname, "workflows-golden.json"));

let w: World;
let m: Masker;

function put(path: string, text: string) {
  const file = join(w.root, path);
  mkdirSync(join(file, ".."), { recursive: true });
  writeFileSync(file, text);
}

const agentMd = (id: string, front = "") =>
  put(
    `agents/${id}/agent.md`,
    `---\nmodel: default\n${front}---\nYou are ${id}.\n`,
  );

/** A verification loop `loop`: a maker, two verifiers and its criteria. */
function loop() {
  const step = (name: string, front: string) =>
    put(
      `workflows/loop/${name}.md`,
      `---\nname: ${name}\ndescription: ${name} step\n${front}---\nDo ${name}.\n`,
    );
  put(
    "workflows/loop/WORKFLOW.md",
    "---\nname: loop\ndescription: Make until checked\nkind: verification-loop\n---\nLoop body.\n",
  );
  step(
    "make",
    "agent: builder\nrole: maker\ncriteria: criteria.md\norder: 1\n",
  );
  step(
    "checks",
    "agent: verifier\nrole: verifier\ncheck: executable\norder: 2\n",
  );
  step("review", "agent: reviewer\nrole: verifier\norder: 3\n");
  step("criteria", "order: 4\n");
}

beforeEach(() => {
  w = new World();
  m = new Masker(w.root);
  // The shared folders: seq and oncall (sequence), loop; x (adaptive) is World's.
  for (const name of ["seq", "oncall"]) {
    cpSync(join(FIXTURES, name), join(w.root, "workflows", name), {
      recursive: true,
    });
  }
  loop();
  agentMd("verifier");
  agentMd("architect");
  // An owner of seq and loop; lead owns oncall and its team's x.
  agentMd("owner", "workflows: [seq, loop]\n");
  agentMd("lead", "handles_feedback: true\nworkflows: [oncall]\n");
});
afterEach(() => w.cleanup());

const load = (id: string) =>
  new Agent({ dir: join(w.agentsDir, id), memoryRoot: w.memoryRoot }).load();

/** One read_workflow call by `agent` on the native path, with the real gate. */
async function read(agent: string, args: Record<string, unknown>) {
  const { gate } = prolog(w.agentsDir);
  const r = w.context(ALLOW, { agent });
  const inputs: GateInput[] = [];
  const ctx = {
    ...r.ctx,
    gate: async (input: GateInput) => {
      inputs.push(input);
      return gate(input);
    },
  };
  const outcome = await runTool({ id: "c1", name: "read_workflow", args }, ctx);
  return m.mask({
    content: outcome.content,
    decision: outcome.decision,
    gateActions: inputs.map((g) => g.action),
    audit: r.audit,
    outgoing: r.ctx.outgoing,
    taskOps: r.ctx.taskOps,
  });
}

async function cli(...args: string[]) {
  const out: string[] = [];
  const err: string[] = [];
  const code = await main(
    [...args, "--db", join(w.root, "agents.db"), "--agents", w.agentsDir],
    { out: (l) => out.push(l), err: (l) => err.push(l) },
  );
  return m.mask({ code, out, err });
}

function app(): Hono {
  return createApp({
    ids: systemIds,
    clock: systemClock,
    store: w.store,
    agentsDir: w.agentsDir,
    token: "page-token",
    port: 7777,
    ...prolog(w.agentsDir),
  });
}

async function http(hono: Hono, path: string) {
  const res = await hono.request(`${BASE}${path}`, {
    headers: { authorization: "Bearer page-token" },
  });
  return m.mask({ status: res.status, body: await res.json() });
}

describe("workflows golden (before workflows become a feature module)", () => {
  it("1. read_workflow reads a sequence's router, a file and a sub-workflow", async () => {
    check("tool.sequence", {
      router: await read("owner", { workflow: "seq" }),
      file: await read("owner", { workflow: "seq", file: "build.md" }),
      sub: await read("owner", { workflow: "/seq/hotfix/" }),
      subFile: await read("owner", {
        workflow: "seq/hotfix",
        file: "patch.md",
      }),
      missingFile: await read("owner", { workflow: "seq", file: "nope.md" }),
      missingSub: await read("owner", { workflow: "seq/nope" }),
    });
  });

  it("2. read_workflow reads a verification loop", async () => {
    check("tool.verification-loop", {
      router: await read("owner", { workflow: "loop" }),
      file: await read("owner", { workflow: "loop", file: "criteria.md" }),
    });
  });

  it("3. read_workflow reads an adaptive workflow", async () => {
    check("tool.adaptive", {
      router: await read("lead", { workflow: "x" }),
      file: await read("lead", { workflow: "x", file: "review.md" }),
    });
  });

  it("4. read_workflow is denied for a workflow the agent does not own", async () => {
    check("tool.deny", {
      notOwned: await read("writer", { workflow: "x" }),
      unknown: await read("owner", { workflow: "ghost" }),
    });
  });

  it("5. read_workflow refuses bad arguments", async () => {
    check("tool.badArgs", [
      await read("owner", {}),
      await read("owner", { workflow: " " }),
      await read("owner", { workflow: "seq", file: "" }),
      await read("owner", { workflow: 3 }),
    ]);
  });

  it("6. the system message and tool order of owners", () => {
    for (const id of ["owner", "lead", "planner", "writer"]) {
      const spec = load(id);
      check(`prompt.${id}`, {
        load: m.mask(systemMessage(spec)),
        turn: m.mask(
          systemMessage(
            withTurnContext(spec, w.store, "t1", w.memoryRoot),
            "turn text",
          ),
        ),
        tools: agentToolSpecs(spec).map((t) => t.name),
      });
    }
  });

  it("7. pnpm cli workflows, with and without --json", async () => {
    check("cli.usage", usage());
    check("cli.good", {
      text: await cli("workflows"),
      json: await cli("workflows", "--json"),
    });
    put(
      "workflows/broken/WORKFLOW.md",
      "---\nname: other\ndescription: d\n---\nBody.\n",
    );
    agentMd("ghosty", "workflows: [ghost]\n");
    check("cli.broken", {
      text: await cli("workflows"),
      json: await cli("workflows", "--json"),
      help: await cli("workflows", "extra"),
    });
  });

  it("8. GET /api/workflows and /api/workflows/:name", async () => {
    put(
      "workflows/broken/WORKFLOW.md",
      "---\nname: other\ndescription: d\n---\nBody.\n",
    );
    agentMd("ghosty", "workflows: [ghost]\n");
    const hono = app();
    check("api.list", await http(hono, "/api/workflows"));
    for (const name of ["seq", "oncall", "loop", "x", "broken", "nope"]) {
      check(`api.detail.${name}`, await http(hono, `/api/workflows/${name}`));
    }
    const res = await hono.request(`${BASE}/api/workflows`);
    check("api.unauthorized", { status: res.status, body: await res.json() });
  });
});

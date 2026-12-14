// Records what the definitions on disk (agents/, teams/, workflows/,
// config/models.json) produce today, before they are read through a
// Definitions repository (hexagonal phase 6, ADR 0142). The repo's own
// folders are copied to a temp root (no node_modules, no user/USER.md), so the
// golden does not depend on the machine; paths are masked as <root>.
// GOLDEN_RECORD=1 rewrites test/features/definitions-golden.json (then run
// pnpm format); otherwise any difference fails. Editing a definition in
// agents/, teams/, workflows/ or config/models.json changes this golden on
// purpose: re-record it with `pnpm golden:record`.
//
// Import surface (retarget these when the modules move):
//   FsAgent, loadAgents        src/adapters/definitions/agents.ts
//   loadTeams                  src/adapters/definitions/teams.ts
//   listWorkflows              src/adapters/definitions/workflow-listing.ts
//   loadWorkflow               src/adapters/definitions/workflows.ts
//   renderRouter               src/core/domain/workflows/router.ts
//   loadModelsConfig           src/adapters/definitions/models.ts
//   ModelCatalog (view)        src/core/app/models/catalog.ts
//   systemMessage, buildContext src/core/app/context.ts
import { cpSync, mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, it } from "vitest";
import {
  FsAgent as Agent,
  loadAgents,
} from "../../src/adapters/definitions/agents.ts";
import { loadModelsConfig } from "../../src/adapters/definitions/models.ts";
import { loadTeams } from "../../src/adapters/definitions/teams.ts";
import { listWorkflows } from "../../src/adapters/definitions/workflow-listing.ts";
import { loadWorkflow } from "../../src/adapters/definitions/workflows.ts";
import { buildContext, systemMessage } from "../../src/core/app/context.ts";
import { ModelCatalog } from "../../src/core/app/models/catalog.ts";
import type { Envelope } from "../../src/core/domain/types.ts";
import { renderRouter } from "../../src/core/domain/workflows/router.ts";
import { systemClock } from "../clock.ts";
import { golden, Masker } from "./golden.ts";

const REPO = join(import.meta.dirname, "..", "..");
const check = golden(join(import.meta.dirname, "definitions-golden.json"));

let root: string;
let agentsDir: string;
let memoryRoot: string;
let m: Masker;

beforeAll(() => {
  root = mkdtempSync(join(tmpdir(), "definitions-golden-"));
  agentsDir = join(root, "agents");
  memoryRoot = join(root, "data", "memory");
  for (const dir of ["agents", "teams", "workflows", "config", "shared"]) {
    cpSync(join(REPO, dir), join(root, dir), {
      recursive: true,
      filter: (src) => !src.split("/").includes("node_modules"),
    });
  }
  // One agent with role notes: a topic that is always loaded, one that is not.
  const notes = join(memoryRoot, "lead", "role");
  mkdirSync(notes, { recursive: true });
  const topic = (name: string, front: string, body: string) => {
    writeFileSync(join(notes, `${name}.md`), `---\n${front}---\n${body}`);
  };
  topic(
    "routing",
    "description: how the lead routes\nload: always\nmodified: 2026-01-02T03:04:05.000Z\n",
    "- Hand each step to one member.\n- Pass the workspace path.\n",
  );
  topic(
    "history",
    "description: past decisions\nmodified: 2026-01-01T00:00:00.000Z\n",
    "- Phase 5 moved the clock.\n",
  );
  m = new Masker(root);
});

afterAll(() => rmSync(root, { recursive: true, force: true }));

/** A spec, or the error text of an agent that does not load. */
function loaded(agent: Agent) {
  try {
    return agent.load();
  } catch (err) {
    return { error: (err as Error).message };
  }
}

const loadAll = () =>
  loadAgents(agentsDir, memoryRoot).map((a) => [a.id, loaded(a)] as const);

const trigger: Envelope = {
  id: "m-trigger",
  thread: "thread-1",
  from: "human",
  to: "lead",
  kind: "tell",
  body: "Please add a retry to the fetcher.",
  hops: 0,
  createdAt: "2026-01-02T03:04:05.000Z",
};

describe("definitions golden (before a Definitions repository)", () => {
  it("1. every agent's loaded spec", () => {
    const all = loadAll();
    check(
      "agents.ids",
      all.map(([id]) => id),
    );
    for (const [id, spec] of all) check(`agent.${id}`, m.mask(spec));
  });

  it("2. every team", () => {
    check("teams", m.mask(loadTeams(agentsDir)));
  });

  it("3. the workflows list and each router", () => {
    const listing = listWorkflows(agentsDir);
    check("workflows.list", m.mask(listing));
    for (const w of listing.workflows) {
      check(
        `workflows.router.${w.owner}.${w.ownerId ?? "-"}.${w.name}`,
        m.mask(renderRouter(loadWorkflow(w.dir, 1, agentsDir), w.name)),
      );
    }
  });

  it("4. the models catalog view, without and with provider keys", () => {
    const config = loadModelsConfig(join(root, "config", "models.json"));
    const factory = {
      create: () => {
        throw new Error("the view builds no client");
      },
    };
    const keys = Object.fromEntries(
      Object.values(config.providers).flatMap((p) =>
        p.apiKeyEnv ? [[p.apiKeyEnv, "secret"]] : [],
      ),
    );
    check("models.config", m.mask(config));
    check(
      "models.view.nokeys",
      new ModelCatalog(config, systemClock, {}, factory).view(),
    );
    check(
      "models.view.keys",
      new ModelCatalog(config, systemClock, keys, factory).view(),
    );
  });

  it("5. one native turn's system prompt and context", () => {
    // builder: a team member with skills, subagents and rules, no notes yet.
    // lead: the team's lead, with the workflows block and role notes.
    for (const id of ["builder", "lead"]) {
      const spec = new Agent({
        dir: join(agentsDir, id),
        memoryRoot,
      }).load();
      check(`turn.${id}`, {
        system: m.mask(systemMessage(spec, "turn text")),
        context: m.mask(
          buildContext(
            spec,
            [{ ...trigger, id: "m-earlier", body: "Earlier message." }],
            { ...trigger, to: id },
            "turn text",
          ),
        ),
      });
    }
  });
});

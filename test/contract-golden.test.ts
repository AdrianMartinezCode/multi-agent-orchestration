// Characterization of the outside contract (HTTP here, MCP and the CLI in
// test/contract/) over one seeded world, so a restructure that changes
// behaviour shows as a diff of test/contract/*.json. Record with
// `pnpm golden:record test/contract-golden.test.ts`.
// Cases named `[wrong-shape]` are the only ones whose wording may change.

import { execFileSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { loadAllAgents } from "../src/adapters/out/definitions/agents.ts";
import { Skill } from "../src/features/skills/domain/model/skill.ts";
import { cliSuite } from "./contract/cli.ts";
import { mcpSuite } from "./contract/mcp.ts";
import {
  buildWorld,
  HOOK_SECRET,
  type Opened,
  type World,
} from "./contract/world.ts";
import { golden } from "./features/golden.ts";
import { projectDeps } from "./support/agents.ts";
import { addExternal } from "./support/externals.ts";
import { noteId, proposeChange } from "./support/memory.ts";
import { enqueue } from "./support/messages.ts";
import { seedProposal } from "./support/seed-question.ts";

type From<T> = T | ((o: Opened) => T | Promise<T>);

type Case = {
  /** `METHOD /pattern`, as `app.routes` names it. */
  route: string;
  name: string;
  path: From<string>;
  body?: From<unknown>;
  /** A body sent as written, not as JSON. */
  raw?: string;
  headers?: From<Record<string, string>>;
  /** An answer that never ends: its status and type only. */
  endless?: boolean;
  /** The gate denies, as it does when the rules fail; it never denies the human otherwise. */
  gateDenies?: boolean;
  setup?: (o: Opened) => unknown;
  /** What changed in the store. */
  after?: (o: Opened) => unknown;
  /** Cuts what follows the rules' text before it is recorded. */
  view?: (body: unknown) => unknown;
  /** Longest list recorded in full. */
  keep?: number;
};

type Json = Record<string, unknown>;
type Extra = Omit<Case, "route" | "name" | "path">;

const get = (
  route: string,
  name: string,
  path: From<string>,
  extra: Extra = {},
): Case => ({ route: `GET ${route}`, name, path, ...extra });
const post = (
  route: string,
  name: string,
  path: From<string>,
  extra: Extra = {},
): Case => ({ route: `POST ${route}`, name, path, ...extra });
const put = (route: string, name: string, extra: Extra): Case => ({
  route: `PUT ${route}`,
  name,
  path: route,
  ...extra,
});

const resolve = async <T>(v: From<T>, o: Opened): Promise<T> =>
  typeof v === "function" ? await (v as (o: Opened) => T)(o) : v;

const json = async (o: Opened, path: string) =>
  (await (await o.request(path)).json()) as unknown;

/** The first object in `value`, depth first, that `ok` accepts. */
function find(value: unknown, ok: (v: Json) => boolean): Json | undefined {
  if (typeof value !== "object" || value === null) return undefined;
  if (!Array.isArray(value) && ok(value as Json)) return value as Json;
  for (const v of Object.values(value)) {
    const found = find(v, ok);
    if (found) return found;
  }
  return undefined;
}

/** Keys and types only: what stays when a rule's text changes. */
function shape(value: unknown, depth = 3): unknown {
  if (value === null) return "null";
  if (typeof value !== "object") return typeof value;
  if (depth === 0) return Array.isArray(value) ? "array" : "object";
  if (Array.isArray(value)) {
    const merged = value.every((v) => typeof v === "object" && v !== null)
      ? Object.assign({}, ...value)
      : value[0];
    return value.length === 0 ? [] : [shape(merged, depth - 1)];
  }
  return Object.fromEntries(
    Object.entries(value).map(([k, v]) => [k, shape(v, depth - 1)]),
  );
}

/** A body whose `trace` is a proof tree over the rules: its shape only. */
const noTrace = (body: unknown) => {
  const b = body as Json;
  return b.trace === undefined ? b : { ...b, trace: shape(b.trace, 1) };
};

/** A recorded trace itself, without the text of its tree. */
const traceView = (body: unknown) => {
  const b = body as Json;
  return b.error
    ? b
    : {
        decisionId: b.decisionId,
        ...(shape(b, 1) as Json),
      };
};

/** Agent details name the repo's rule files, which change with any new rule. */
const noRuleFiles = (body: unknown) => {
  const b = body as { rules?: { files?: string[] } };
  if (b.rules?.files?.length) b.rules.files = ["<rule files>"];
  return b;
};

/**
 * A scorecard's versions are the git history of its target's folder; for the
 * plugin fixtures that is this repo's own, which every commit may change.
 */
const noVersions = (body: unknown) => {
  const b = body as { scorecards: { versions?: unknown[] }[] };
  for (const card of b.scorecards) {
    if (card.versions?.length) card.versions = ["<git versions>"];
  }
  return b;
};

// --- Seeded things, found by what they are. ---

const task = (o: Opened, input: string) => {
  const found = o.store.tasks
    .list({ limit: 1000, allUnfinished: true })
    .find((t) => t.input.startsWith(input));
  if (!found) throw new Error(`no seeded task '${input}'`);
  return found;
};
const DONE = "Compare durable queues";
const WORKING = "What do A2A task states";
const ASKING = "Research model routers.";
const PLANNED = "Workflow: adaptive-change\nWorkspace";

const taskPath =
  (input: string, tail = "") =>
  (o: Opened) =>
    `/api/tasks/${task(o, input).id}${tail}`;

const approval = (o: Opened) => {
  const found = o.store.approvals.pending()[0];
  if (!found) throw new Error("no pending approval");
  return found;
};

const message = (o: Opened, thread: string) => {
  const found = o.store.threadMessages(thread)[0];
  if (!found) throw new Error(`no message in ${thread}`);
  return found;
};

const thread = (o: Opened, id: string) =>
  o.store.threadMessages(id).map(({ from, to, kind, status, body }) => ({
    from,
    to,
    kind,
    status,
    body: body.slice(0, 80),
  }));

const taskRow = (o: Opened, input: string) => {
  const t = task(o, input);
  return { task: t, events: o.store.tasks.events(t.id, 0, 1000).slice(-3) };
};

const decisions = async (o: Opened) =>
  (await json(o, "/api/gate/decisions?limit=50")) as { decisions: Json[] };

const decision = async (o: Opened, ok: (d: Json) => boolean) => {
  const found = (await decisions(o)).decisions.find(ok);
  if (!found) throw new Error("no such seeded decision");
  return found;
};
// A decision with no stored term answers with its action's kind.
const hasTerm = (d: Json) => d.action !== d.actionKind;
const noTerm = (d: Json) => d.action === d.actionKind;

/** A seeded note of the builder, proposed for an edit by an outside session. */
function propose(o: Opened) {
  return proposeChange(
    {
      store: o.store,
      memoryRoot: o.memoryRoot,
      ...projectDeps(o.project),
    },
    "external:term",
    {
      agent: "builder",
      noteId: noteId(
        "builder",
        "role",
        null,
        "git",
        "Push only to claude/ branches; never force.",
      ),
      op: "edit",
      text: "Run the whole suite before a commit.",
    },
  );
}
const change = (o: Opened) => {
  const found = o.store.memoryChanges.all()[0];
  if (!found) throw new Error("no memory change");
  return found;
};
const changeState = async (o: Opened) => ({
  change: change(o),
  memory: find(await json(o, "/api/memory"), (v) => v.agent === "builder"),
});

const queued = async (o: Opened) => {
  const item = find(
    await json(o, "/api/evals/labels/queue"),
    (v) =>
      typeof v.rubric === "string" &&
      typeof (v.taskId ?? v.task_id) === "string",
  );
  if (!item) throw new Error("nothing to label");
  return {
    task_id: (item.taskId ?? item.task_id) as string,
    rubric: item.rubric as string,
  };
};

const propose1 = (o: Opened) =>
  seedProposal(o.store.questions, "q-demo1", {
    choices: ["Build"],
    answer: "Build",
    by: "external:term",
  });

// --- GET ---

/** One published skill: the world's store has none. */
const seedSkill = ({ store }: Opened) => {
  const write = Skill.create(
    { id: "sk-review", name: "review", scope: "global", tags: ["review"] },
    {
      description: "Reviews a change.",
      files: [{ path: "SKILL.md", text: "Read the diff.\n" }],
      contentHash: "hash-1",
      by: { kind: "human", id: "human", task: null },
      why: "",
      tainted: false,
      at: "2026-01-02T03:04:05.000Z",
    },
    true,
  );
  store.skills.add(write.skill, write.version, write.decision);
};
const seeded = { setup: seedSkill };

const reads: Case[] = [
  get("/api/skills", "every skill", "/api/skills", seeded),
  get("/api/skills", "bad tag", "/api/skills?tag=nope"),
  get("/api/skills", "no token", "/api/skills", { headers: {} }),
  get("/api/skills/:id", "one skill", "/api/skills/sk-review", seeded),
  get("/api/skills/:id", "unknown skill", "/api/skills/nope"),
  get(
    "/api/skills/:id/versions/:version",
    "one version",
    "/api/skills/sk-review/versions/1",
    seeded,
  ),
  get(
    "/api/skills/:id/versions/:version",
    "unknown version",
    "/api/skills/sk-review/versions/9",
    seeded,
  ),
  get("/api/agents", "every agent", "/api/agents", { keep: 30 }),
  get("/api/agents", "no token", "/api/agents", { headers: {} }),
  get("/api/agents/:id", "lead", "/api/agents/lead", { view: noRuleFiles }),
  get("/api/agents/:id", "builder", "/api/agents/builder", {
    view: noRuleFiles,
  }),
  get("/api/agents/:id", "plugin agent", "/api/agents/audio.mixer", {
    view: noRuleFiles,
  }),
  get("/api/agents/:id", "unknown id", "/api/agents/nobody"),
  get(
    "/api/agents/:id/turns/:messageId/steps",
    "researcher's turn",
    (o) =>
      `/api/agents/researcher/turns/${
        o.store.threadMessages("t-demo-plan").find((m) => m.to === "researcher")
          ?.id
      }/steps`,
  ),
  get(
    "/api/agents/:id/turns/:messageId/steps",
    "another agent's turn",
    (o) => `/api/agents/builder/turns/${message(o, "t-demo-plan").id}/steps`,
  ),
  get(
    "/api/agents/:id/turns/:messageId/steps",
    "unknown id",
    "/api/agents/lead/turns/nothing/steps",
  ),
  get("/api/teams", "every team", "/api/teams"),
  get("/api/models", "the catalog", "/api/models"),
  get("/api/log", "latest", "/api/log"),
  get("/api/log", "one thread", "/api/log?thread=t-demo-code"),
  get("/api/log", "limit 2", "/api/log?limit=2"),
  get("/api/log", "bad limit", "/api/log?limit=0"),
  get("/api/threads", "latest", "/api/threads"),
  get("/api/threads", "limit 2", "/api/threads?limit=2"),
  get("/api/threads", "bad limit", "/api/threads?limit=1001"),
  get(
    "/api/threads/:id/graph",
    "plan thread",
    "/api/threads/t-demo-plan/graph",
  ),
  get("/api/threads/:id/graph", "unknown id", "/api/threads/none/graph"),
  get(
    "/api/threads/:id/subagents",
    "researcher's subagent",
    "/api/threads/t-demo-plan/subagents?agent=researcher&type=research-worker",
  ),
  get(
    "/api/threads/:id/subagents",
    "no type",
    "/api/threads/t-demo-plan/subagents?agent=researcher",
  ),
  get(
    "/api/threads/:id/subagents",
    "unknown id",
    "/api/threads/none/subagents?agent=a&type=b",
  ),
  get(
    "/api/threads/:id/metrics",
    "plan thread",
    "/api/threads/t-demo-plan/metrics",
  ),
  get("/api/threads/:id/metrics", "unknown id", "/api/threads/none/metrics"),
  get("/api/threads/:id/messages", "all", "/api/threads/t-demo-plan/messages", {
    keep: 3,
  }),
  get(
    "/api/threads/:id/messages",
    "between two",
    "/api/threads/t-demo-plan/messages?a=lead&b=researcher",
  ),
  get(
    "/api/threads/:id/messages",
    "only a",
    "/api/threads/t-demo-plan/messages?a=lead",
  ),
  get("/api/threads/:id/messages", "unknown id", "/api/threads/none/messages"),
  get("/api/metrics", "by agent", "/api/metrics", { keep: 30 }),
  get("/api/metrics", "by model", "/api/metrics?by=model"),
  get(
    "/api/metrics",
    "one thread by day",
    "/api/metrics?by=thread&scope=thread:t-demo-plan&since=7d&bucket=1d",
  ),
  get("/api/metrics", "bad by", "/api/metrics?by=x"),
  get("/api/metrics", "bad scope", "/api/metrics?scope=x"),
  get("/api/metrics", "bad since", "/api/metrics?since=x"),
  get("/api/metrics", "bad bucket", "/api/metrics?bucket=x"),
  get("/api/metrics/turns", "latest", "/api/metrics/turns"),
  get(
    "/api/metrics/turns",
    "one agent",
    "/api/metrics/turns?agent=lead&limit=2&since=30d",
  ),
  get("/api/metrics/turns", "bad limit", "/api/metrics/turns?limit=501"),
  get("/api/metrics/turns", "bad since", "/api/metrics/turns?since=x"),
  get("/api/gate/decisions", "latest", "/api/gate/decisions", { keep: 30 }),
  get("/api/gate/decisions", "denials", "/api/gate/decisions?decision=deny"),
  get("/api/gate/decisions", "bad limit", "/api/gate/decisions?limit=x"),
  get("/api/gate/decisions/:id", "traced", async (o) => {
    return `/api/gate/decisions/${(await decision(o, hasTerm)).id}`;
  }),
  get("/api/gate/decisions/:id", "unknown id", "/api/gate/decisions/999999"),
  get(
    "/api/gate/decisions/:id/trace",
    "recorded",
    async (o) =>
      `/api/gate/decisions/${(await decision(o, (d) => hasTerm(d) && d.decision === "deny")).id}/trace`,
    { view: traceView },
  ),
  get(
    "/api/gate/decisions/:id/trace",
    "not recorded",
    async (o) => `/api/gate/decisions/${(await decision(o, noTerm)).id}/trace`,
  ),
  get(
    "/api/gate/decisions/:id/trace",
    "unknown id",
    "/api/gate/decisions/999999/trace",
  ),
  get("/api/gate/rules", "version and entities", "/api/gate/rules", {
    view: (b) => shape(b),
  }),
  get(
    "/api/gate/rules/affected",
    "by predicate",
    "/api/gate/rules/affected?pred=bash_allowed/2",
    { view: (b) => shape(b) },
  ),
  get(
    "/api/gate/rules/affected",
    "by rule",
    "/api/gate/rules/affected?rule=push_no_force",
    { view: (b) => shape(b) },
  ),
  get("/api/gate/rules/affected", "neither", "/api/gate/rules/affected"),
  get(
    "/api/gate/rules/affected",
    "unknown rule",
    "/api/gate/rules/affected?rule=no_such_rule",
  ),
  get("/api/gate/rules/:entity", "builder", "/api/gate/rules/agent:builder", {
    view: (b) => shape(b),
  }),
  get("/api/gate/rules/:entity", "unknown id", "/api/gate/rules/nobody"),
  get("/api/settings/gate-traces", "defaults", "/api/settings/gate-traces"),
  get("/api/tasks", "latest", "/api/tasks?limit=5"),
  get("/api/tasks", "bad limit", "/api/tasks?limit=x"),
  get("/api/tasks/:id", "completed", taskPath(DONE), { keep: 4 }),
  get("/api/tasks/:id", "with a child", taskPath("Add a team filter")),
  get("/api/tasks/:id", "unknown id", "/api/tasks/t_00000000"),
  get("/api/tasks/:id/stream", "completed", taskPath(DONE, "/stream")),
  get("/api/tasks/:id/stream", "after the last but one", async (o) => {
    const t = task(o, DONE);
    const last = o.store.tasks.events(t.id, 0, 1000).at(-2)?.seq;
    return `/api/tasks/${t.id}/stream?after=${last}`;
  }),
  get("/api/tasks/:id/stream", "unknown id", "/api/tasks/t_00000000/stream"),
  get("/api/tasks/:id/plan", "large plan", taskPath(PLANNED, "/plan")),
  get("/api/tasks/:id/plan", "no plan", taskPath(DONE, "/plan")),
  get("/api/tasks/:id/plan", "unknown id", "/api/tasks/t_00000000/plan"),
  get("/api/feedback", "latest", "/api/feedback?limit=5"),
  get("/api/feedback", "one agent", "/api/feedback?agent=reviewer"),
  get("/api/feedback", "bad limit", "/api/feedback?limit=-1"),
  get("/api/feedback", "bad status", "/api/feedback?status=x"),
  get("/api/feedback/:id", "a rating", "/api/feedback/fb-demo-0"),
  get("/api/feedback/:id", "unknown id", "/api/feedback/fb_00000000"),
  get("/api/approvals", "pending", "/api/approvals"),
  get("/api/questions", "pending", "/api/questions"),
  get("/api/memory", "every agent", "/api/memory", { keep: 20 }),
  get(
    "/api/memory/claude",
    "a repo with no notes",
    "/api/memory/claude?path=/home/demo/repo",
  ),
  get("/api/memory/claude", "no path", "/api/memory/claude"),
  get("/api/memory/changes", "none pending", "/api/memory/changes"),
  get("/api/memory/changes", "one pending", "/api/memory/changes", {
    setup: propose,
  }),
  get("/api/memory/changes", "all", "/api/memory/changes?status=all", {
    setup: async (o) => {
      const made = await propose(o);
      o.store.memoryChanges.decide(
        made.id,
        "rejected",
        "human",
        new Date().toISOString(),
      );
    },
  }),
  get("/api/evals/scorecards", "every target", "/api/evals/scorecards", {
    view: noVersions,
    keep: 3,
  }),
  get(
    "/api/evals/scorecards",
    "one target",
    "/api/evals/scorecards?target=builder&bucket=week&since=30d",
    { view: noVersions },
  ),
  get(
    "/api/evals/scorecards",
    "unknown target",
    "/api/evals/scorecards?target=nobody",
    { view: noVersions },
  ),
  get("/api/evals/scorecards", "bad since", "/api/evals/scorecards?since=x"),
  get("/api/evals/labels/queue", "two", "/api/evals/labels/queue?limit=2"),
  get(
    "/api/evals/labels/queue",
    "bad limit",
    "/api/evals/labels/queue?limit=0",
  ),
  get("/api/evals/labels/count", "total", "/api/evals/labels/count"),
  get("/api/evals/labelling", "first page", "/api/evals/labelling?limit=3"),
  get("/api/evals/labelling", "bad state", "/api/evals/labelling?state=x"),
  get("/api/evals/labelling", "bad offset", "/api/evals/labelling?offset=-1"),
  get("/api/evals/calibration", "every rubric", "/api/evals/calibration"),
  get(
    "/api/evals/calibration",
    "one rubric",
    "/api/evals/calibration?rubric=overall",
  ),
  get("/api/evals/runs", "every run", "/api/evals/runs"),
  get("/api/evals/runs", "one target", "/api/evals/runs?target=reviewer"),
  get("/api/evals/runs/:id", "a run", "/api/evals/runs/run-demo-1"),
  get("/api/evals/runs/:id", "unknown id", "/api/evals/runs/none"),
  get("/api/evals/reports", "newest", "/api/evals/reports"),
  get(
    "/api/evals/reports",
    "one target and status",
    "/api/evals/reports?target=builder&status=closed&limit=1",
  ),
  get("/api/evals/reports", "bad status", "/api/evals/reports?status=x"),
  get("/api/evals/reports/:id", "a report", "/api/evals/reports/rp_demo_open"),
  get("/api/evals/reports/:id", "unknown id", "/api/evals/reports/none"),
  get("/api/db", "table counts", "/api/db", { keep: 50 }),
  get("/api/db/:table", "messages", "/api/db/messages?limit=2"),
  get("/api/db/:table", "older rows", "/api/db/messages?limit=2&before=3"),
  get("/api/db/:table", "bad limit", "/api/db/messages?limit=201"),
  get("/api/db/:table", "unknown table", "/api/db/nothing"),
  get("/api/plugins", "registered", "/api/plugins"),
  get("/api/workflow-shapes", "active shapes", "/api/workflow-shapes"),
  get(
    "/api/workflow-shapes/defaults",
    "no defaults",
    "/api/workflow-shapes/defaults",
  ),
  get("/api/workflow-shapes/:ref", "unknown id", "/api/workflow-shapes/none"),
  get(
    "/api/workflow-shapes/:ref/versions",
    "unknown id",
    "/api/workflow-shapes/none/versions",
  ),
  get("/api/workflow-runs", "no runs", "/api/workflow-runs"),
  get("/api/workflow-runs", "of a shape", "/api/workflow-runs?shape=none"),
  get("/api/workflow-runs", "unknown before", "/api/workflow-runs?before=none"),
  get("/api/workflow-runs/:id", "unknown id", "/api/workflow-runs/none"),
  get("/api/workflows", "every workflow", "/api/workflows", { keep: 20 }),
  get(
    "/api/workflows/:name",
    "old runs, one with a plan",
    "/api/workflows/adaptive-change",
    {
      keep: 4,
    },
  ),
  get(
    "/api/workflows/:name",
    "old runs of a loop",
    "/api/workflows/verify-change",
    {
      keep: 4,
    },
  ),
  get("/api/workflows/:name", "unknown id", "/api/workflows/none"),
];

// --- POST and PUT ---

const messages = "/api/messages";
const tasks = "/api/tasks";
const cancelThread = "/api/threads/:id/cancel";
const reply = "/api/tasks/:id/reply";
const cancel = "/api/tasks/:id/cancel";
const rate = "/api/tasks/:id/feedback";
const decide = "/api/approvals/:id";
const answer = "/api/questions/:id";
const confirm = "/api/questions/:id/confirm";
const apply = "/api/memory/changes/:id/confirm";
const reject = "/api/memory/changes/:id/reject";
const labels = "/api/evals/labels";
const settings = "/api/evals/labelling/settings";
const reports = "/api/evals/reports";
const reeval = "/api/gate/decisions/:id/reevaluate";
const explain = "/api/gate/explain";
const matrix = "/api/gate/matrix";
const traces = "/api/settings/gate-traces";

const posted = (o: Opened) => ({
  queued: o.store.logReader
    .read({ limit: 3 })
    .map((r) => JSON.parse(JSON.stringify(r)) as unknown),
});
const approvals = (o: Opened) => ({ pending: o.store.approvals.pending() });
const question = (o: Opened) => ({
  question: o.store.questions.get("q-demo1"),
  thread: thread(o, "t-demo-plan").slice(-2),
});
const onApproval = (o: Opened) => `/api/approvals/${approval(o).id}`;
const onChange = (tail: string) => async (o: Opened) =>
  `/api/memory/changes/${change(o).id}/${tail}`;

const shapes = "/api/workflow-shapes";
const aShape = {
  name: "one-step",
  title: "One step",
  description: "Builds",
  when_to_use: "A change",
  not_for: "A question",
  start: "a",
  nodes: [
    {
      id: "a",
      kind: "agent",
      agent: "builder",
      instructions: "Do it",
      outcomes: ["done"],
    },
    { id: "done", kind: "end", name: "done", result: "success" },
  ],
  edges: [{ from: "a", to: "done", on: "done" }],
};

const writes: Case[] = [
  post(shapes, "refused shape", shapes, { body: { shape: {} } }),
  post(shapes, "[wrong-shape]", shapes, { body: { scope: 1 } }),
  {
    ...post(`${shapes}/:ref`, "unknown id", `${shapes}/none`, {
      body: { version: 1, shape: aShape },
    }),
    route: `PUT ${shapes}/:ref`,
  },
  post(`${shapes}/:ref/archive`, "unknown id", `${shapes}/none/archive`),
  post(`${shapes}/:ref/restore`, "unknown id", `${shapes}/none/restore`),
  post(`${shapes}/defaults`, "all off", `${shapes}/defaults`, {
    body: { on: false },
  }),
  post(messages, "to an agent", messages, {
    body: { to: "lead", body: "Hello." },
    after: posted,
  }),
  post(messages, "into a thread", messages, {
    body: { to: "builder", body: "Again.", thread: "t-demo-code" },
    after: (o) => thread(o, "t-demo-code"),
  }),
  post(messages, "[wrong-shape]", messages, { body: { to: "lead" } }),
  post(messages, "not JSON [wrong-shape]", messages, { raw: "nope" }),
  post(messages, "unknown id", messages, {
    body: { to: "nobody", body: "Hello." },
  }),
  post(messages, "no token", messages, {
    body: { to: "lead", body: "Hello." },
    headers: { "content-type": "application/json" },
  }),

  post(cancelThread, "a thread", "/api/threads/t-demo-code/cancel", {
    after: (o) => thread(o, "t-demo-code"),
  }),
  post(
    cancelThread,
    "body ignored [wrong-shape]",
    "/api/threads/t-demo-code/cancel",
    {
      raw: "nope",
    },
  ),
  post(cancelThread, "unknown id", "/api/threads/none/cancel"),

  post(tasks, "to an agent", tasks, {
    body: { agent: "researcher", input: "Find the limits." },
    after: (o) => taskRow(o, "Find the limits."),
  }),
  post(tasks, "with a workspace", tasks, {
    body: {
      agent: "builder",
      input: "Fix the parser.",
      workspace: "/home/demo/app",
    },
    after: (o) => taskRow(o, "Fix the parser."),
  }),
  post(tasks, "refused workspace", tasks, {
    body: {
      agent: "builder",
      input: "Fix the parser.",
      workspace: "/home/demo/nowhere",
    },
  }),
  post(tasks, "[wrong-shape]", tasks, { body: { agent: "researcher" } }),
  post(tasks, "blank input", tasks, {
    body: { agent: "researcher", input: " " },
  }),
  post(tasks, "refused by the gate", tasks, {
    gateDenies: true,
    body: { agent: "researcher", input: "Find the limits." },
  }),
  post(tasks, "unknown id", tasks, {
    body: { agent: "nobody", input: "Hello." },
  }),

  post(reply, "to a question", taskPath(ASKING, "/reply"), {
    body: { message: "Cost, and any licence." },
    after: (o) => taskRow(o, ASKING),
  }),
  post(reply, "refused by the gate", taskPath(ASKING, "/reply"), {
    gateDenies: true,
    body: { message: "Cost." },
  }),
  post(reply, "stale question", taskPath(ASKING, "/reply"), {
    body: { message: "Cost.", asked: 1 },
  }),
  post(reply, "a finished task", taskPath(DONE, "/reply"), {
    body: { message: "One more thing." },
    after: (o) => taskRow(o, DONE),
  }),
  post(reply, "[wrong-shape]", taskPath(ASKING, "/reply"), {
    body: { message: " " },
  }),
  post(reply, "asked not a number [wrong-shape]", taskPath(ASKING, "/reply"), {
    body: { message: "Cost.", asked: "1" },
  }),
  post(reply, "unknown id", "/api/tasks/t_00000000/reply", {
    body: { message: "Hello." },
  }),

  post(cancel, "a working task", taskPath(WORKING, "/cancel"), {
    after: (o) => taskRow(o, WORKING),
  }),
  post(cancel, "a finished task", taskPath(DONE, "/cancel")),
  post(cancel, "body ignored [wrong-shape]", taskPath(WORKING, "/cancel"), {
    raw: "nope",
  }),
  post(cancel, "unknown id", "/api/tasks/t_00000000/cancel"),

  post(
    "/api/workflow-runs/:id/cancel",
    "unknown id",
    "/api/workflow-runs/none/cancel",
  ),
  post(
    "/api/workflow-runs/:id/decide",
    "body not a decision [wrong-shape]",
    "/api/workflow-runs/none/decide",
    { raw: "{}" },
  ),
  post(
    "/api/workflow-runs/:id/revise",
    "body with no change [wrong-shape]",
    "/api/workflow-runs/none/revise",
    { raw: "{}" },
  ),

  post(rate, "a finished task", taskPath(DONE, "/feedback"), {
    body: {
      rating: "bad",
      categories: [],
      comment: "Missed NATS.",
      expected: "All three.",
    },
    after: (o) => json(o, "/api/feedback?limit=1"),
  }),
  post(rate, "an unfinished task", taskPath(WORKING, "/feedback"), {
    body: { rating: "good" },
  }),
  post(rate, "[wrong-shape]", taskPath(DONE, "/feedback"), { body: [] }),
  post(rate, "bad rating [wrong-shape]", taskPath(DONE, "/feedback"), {
    body: { rating: "great" },
  }),
  post(rate, "unknown id", "/api/tasks/t_00000000/feedback", {
    body: { rating: "good" },
  }),

  post(decide, "approve", onApproval, {
    body: { approve: true },
    after: approvals,
  }),
  post(decide, "deny with a reason", onApproval, {
    body: { approve: false, reason: "Not now." },
    after: (o) => ({
      ...approvals(o),
      thread: thread(o, "t-demo-code").slice(-2),
    }),
  }),
  post(
    decide,
    "already decided",
    async (o) => {
      const path = onApproval(o);
      await o.request(path, { method: "POST", body: '{"approve":true}' });
      return path;
    },
    { body: { approve: false } },
  ),
  post(decide, "[wrong-shape]", onApproval, { body: { approve: "yes" } }),
  post(decide, "unknown id", "/api/approvals/none", {
    body: { approve: true },
  }),

  post(answer, "a choice", "/api/questions/q-demo1", {
    body: { choices: ["Build"] },
    after: question,
  }),
  post(answer, "not an option", "/api/questions/q-demo1", {
    body: { choices: ["Nope"] },
  }),
  post(answer, "already answered", "/api/questions/q-demo1", {
    setup: (o) =>
      o.request("/api/questions/q-demo1", {
        method: "POST",
        body: '{"choices":["Build"]}',
      }),
    body: { text: "Again." },
  }),
  post(answer, "[wrong-shape]", "/api/questions/q-demo1", {
    body: { choices: "Build" },
  }),
  post(answer, "unknown id", "/api/questions/none", { body: { text: "Yes." } }),

  post(confirm, "a proposal", "/api/questions/q-demo1/confirm", {
    setup: propose1,
    body: (o: Opened) => ({
      proposedAt: o.store.questions.get("q-demo1")?.proposal?.at,
    }),
    after: question,
  }),
  post(confirm, "a swapped proposal", "/api/questions/q-demo1/confirm", {
    setup: propose1,
    body: { proposedAt: "2000-01-01T00:00:00.000Z" },
  }),
  post(confirm, "no proposal", "/api/questions/q-demo1/confirm", {
    body: { proposedAt: "2000-01-01T00:00:00.000Z" },
  }),
  post(confirm, "[wrong-shape]", "/api/questions/q-demo1/confirm", {
    body: {},
  }),
  post(confirm, "unknown id", "/api/questions/none/confirm", {
    body: { proposedAt: "2000-01-01T00:00:00.000Z" },
  }),

  post(apply, "a pending change", onChange("confirm"), {
    setup: propose,
    after: changeState,
  }),
  post(apply, "already rejected", onChange("confirm"), {
    setup: async (o) => {
      const made = await propose(o);
      o.store.memoryChanges.decide(
        made.id,
        "rejected",
        "human",
        new Date().toISOString(),
      );
    },
  }),
  post(apply, "body ignored [wrong-shape]", onChange("confirm"), {
    setup: propose,
    raw: "nope",
  }),
  post(apply, "unknown id", "/api/memory/changes/none/confirm"),

  post(reject, "with a reason", onChange("reject"), {
    setup: propose,
    body: { reason: "Keep it." },
    after: changeState,
  }),
  post(reject, "already rejected", onChange("reject"), {
    setup: async (o) => {
      const made = await propose(o);
      o.store.memoryChanges.decide(
        made.id,
        "rejected",
        "human",
        new Date().toISOString(),
      );
    },
  }),
  post(reject, "[wrong-shape]", onChange("reject"), {
    setup: propose,
    body: { reason: 1 },
  }),
  post(reject, "unknown id", "/api/memory/changes/none/reject"),

  post(labels, "a queued item", labels, {
    body: async (o: Opened) => ({ ...(await queued(o)), verdict: "pass" }),
    after: (o) => json(o, "/api/evals/labels/count"),
  }),
  post(labels, "[wrong-shape]", labels, { body: { rubric: "overall" } }),
  post(labels, "not JSON [wrong-shape]", labels, { raw: "nope" }),
  post(labels, "bad verdict [wrong-shape]", labels, {
    body: async (o: Opened) => ({ ...(await queued(o)), verdict: "maybe" }),
  }),
  post(labels, "unknown id", labels, {
    body: { task_id: "t_00000000", rubric: "overall", verdict: "pass" },
  }),

  put(settings, "switch on", {
    body: { enabled: true, maxRunning: 2, dailyUsd: 3, taskUsd: 0.5 },
    after: (o) => o.store.labelJobs.settings(),
  }),
  put(settings, "[wrong-shape]", { body: { maxRunning: 0 } }),
  put(settings, "not JSON [wrong-shape]", { raw: "nope" }),

  post(reports, "a bug", reports, {
    body: {
      target: "builder",
      kind: "bug",
      what: "Left a file behind.",
      expected: "Remove it.",
    },
    after: (o) => json(o, "/api/evals/reports?limit=1"),
  }),
  post(reports, "[wrong-shape]", reports, { body: { target: "builder" } }),
  post(reports, "not JSON [wrong-shape]", reports, { raw: "nope" }),
  post(reports, "unknown id", reports, {
    body: { target: "nobody", kind: "bug", what: "Left a file behind." },
  }),

  post(
    reeval,
    "a stored decision",
    async (o) =>
      `/api/gate/decisions/${(await decision(o, hasTerm)).id}/reevaluate`,
    { view: noTrace },
  ),
  post(
    reeval,
    "no action stored",
    async (o) =>
      `/api/gate/decisions/${(await decision(o, noTerm)).id}/reevaluate`,
  ),
  post(
    reeval,
    "body ignored [wrong-shape]",
    async (o) =>
      `/api/gate/decisions/${(await decision(o, hasTerm)).id}/reevaluate`,
    { raw: "nope", view: noTrace },
  ),
  post(reeval, "unknown id", "/api/gate/decisions/999999/reevaluate"),

  post(explain, "a stored action", explain, {
    body: async (o: Opened) => ({
      agent: "builder",
      action: (await decision(o, hasTerm)).action,
    }),
    view: noTrace,
  }),
  post(explain, "bad action", explain, {
    body: { agent: "builder", action: "((" },
  }),
  post(explain, "[wrong-shape]", explain, { body: { agent: "builder" } }),
  post(explain, "unknown id", explain, {
    body: async (o: Opened) => ({
      agent: "nobody",
      action: (await decision(o, hasTerm)).action,
    }),
  }),

  post(matrix, "two agents", matrix, {
    body: async (o: Opened) => ({
      agents: ["builder", "reviewer"],
      actions: [{ label: "bash", term: (await decision(o, hasTerm)).action }],
    }),
  }),
  post(matrix, "[wrong-shape]", matrix, { body: { actions: "x" } }),
  post(matrix, "unknown id", matrix, {
    body: async (o: Opened) => ({
      agents: ["nobody"],
      actions: [{ label: "bash", term: (await decision(o, hasTerm)).action }],
    }),
  }),

  put(traces, "new settings", {
    body: { default: "all", agents: { builder: "off" } },
    after: (o) => o.store.traceSettings.get(),
  }),
  put(traces, "[wrong-shape]", { body: { default: "all" } }),
  put(traces, "unknown id", {
    body: { default: "all", agents: { nobody: "off" } },
    after: (o) => o.store.traceSettings.get(),
  }),
];

// --- Outside /api: webhooks, outside sessions and the gate hooks. ---

const auth = (token: string) => ({ authorization: `Bearer ${token}` });
const hooked = auth(HOOK_SECRET);
const outside = (o: Opened) =>
  auth(addExternal(o.store.externals, "contract-outside").token);
/** The token of an open turn of the builder. */
const inTurn = (o: Opened) => {
  const agent = loadAllAgents(
    join(world.root, "agents"),
    [],
    o.memoryRoot,
  ).find((a) => a.id === "builder");
  if (!agent) throw new Error("no builder");
  const message = enqueue(o.store, {
    thread: "t-contract",
    from: "human",
    to: "builder",
    kind: "tell",
    body: "Check the contract.",
    hops: 0,
  });
  return auth(
    o.turns.open({ agent, message, workdir: "/home/demo/repo" }).token,
  );
};

const session = "0f8b6c1e-2222-4333-8444-555566667777";
const hook = "/hooks/:name";
const stream = "/external/stream";
const notices = "/external/notices";
const subscriptions = "/external/subscriptions";
const bash = { tool_name: "Bash", tool_input: { command: "git status" } };
const agy = {
  toolCall: { name: "run_command", args: { CommandLine: "git status" } },
  cwd: "/home/demo/repo",
};

const outer: Case[] = [
  post(hook, "a source", "/hooks/ci", {
    headers: hooked,
    body: { build: "failed" },
    after: posted,
  }),
  post(hook, "bad size", "/hooks/ci", {
    headers: hooked,
    raw: "x".repeat(64 * 1024 + 1),
  }),
  post(hook, "bad secret", "/hooks/ci", { headers: auth("nope"), body: {} }),
  post(hook, "unknown source", "/hooks/none", { headers: hooked, body: {} }),

  get(stream, "a caller", stream, { headers: outside, endless: true }),
  get(stream, "unknown token", stream, { headers: auth("nope") }),

  get(notices, "nothing pending", `${notices}?session=${session}&wait=0`, {
    headers: outside,
  }),
  get(notices, "bad session", `${notices}?session=%20`, { headers: outside }),
  get(notices, "bad wait", `${notices}?wait=x`, { headers: outside }),
  get(notices, "unknown token", notices, { headers: auth("nope") }),

  post(subscriptions, "a task and an unknown name", subscriptions, {
    headers: outside,
    body: (o: Opened) => ({
      session,
      subscribe: [{ target: task(o, WORKING).id }, { target: "nobody" }],
    }),
  }),
  post(subscriptions, "bad session [wrong-shape]", subscriptions, {
    headers: outside,
    raw: "nope",
  }),
  post(subscriptions, "unknown token", subscriptions, {
    headers: auth("nope"),
    body: { session },
  }),

  post("/external/reactions", "a message", "/external/reactions", {
    headers: outside,
    body: {
      session,
      tasks: [],
      messages: [{ uuid: "m1", at: "2026-12-22T11:00:00.000Z", text: "Good." }],
    },
  }),
  post("/external/reactions", "[wrong-shape]", "/external/reactions", {
    headers: outside,
    body: {},
  }),
  post("/external/reactions", "unknown token", "/external/reactions", {
    headers: auth("nope"),
    body: {},
  }),

  post("/gate", "a tool call", "/gate", { headers: inTurn, body: bash }),
  post("/gate", "[wrong-shape]", "/gate", { headers: inTurn, body: {} }),
  post("/gate", "no token", "/gate", { headers: {}, body: bash }),
  post("/gate", "unknown token", "/gate", {
    headers: auth("nope"),
    body: bash,
  }),

  post("/gate/antigravity", "a tool call", "/gate/antigravity", {
    headers: inTurn,
    body: agy,
  }),
  post(
    "/gate/antigravity",
    "body not JSON [wrong-shape]",
    "/gate/antigravity",
    {
      headers: inTurn,
      raw: "nope",
    },
  ),
  post("/gate/antigravity", "unknown token", "/gate/antigravity", {
    headers: auth("nope"),
    body: agy,
  }),
];

// --- Which may be refused. ---

/** A case name that says it is a refusal. */
const REFUSAL_NAME = /\[wrong-shape\]|^(unknown|bad|refused) |^no token$/;
/** The other cases meant to be refused; each must be. */
const REFUSED = new Set([
  "GET /api/agents/:id/turns/:messageId/steps :: another agent's turn",
  "GET /api/gate/decisions/:id/trace :: not recorded",
  "GET /api/gate/rules/affected :: neither",
  "GET /api/memory/claude :: no path",
  "GET /api/tasks/:id/plan :: no plan",
  "GET /api/threads/:id/messages :: only a",
  "GET /api/threads/:id/subagents :: no type",
  "POST /api/approvals/:id :: already decided",
  "POST /api/gate/decisions/:id/reevaluate :: no action stored",
  "POST /api/memory/changes/:id/confirm :: already rejected",
  "POST /api/memory/changes/:id/reject :: already rejected",
  "POST /api/questions/:id :: already answered",
  "POST /api/questions/:id :: not an option",
  "POST /api/questions/:id/confirm :: a swapped proposal",
  "POST /api/questions/:id/confirm :: no proposal",
  "POST /api/tasks :: blank input",
  "POST /api/tasks/:id/feedback :: an unfinished task",
  "POST /api/tasks/:id/reply :: a finished task",
  "POST /api/tasks/:id/reply :: stale question",
]);

// --- Running them. ---

const key = (c: Case) => `${c.route} :: ${c.name}`;
const byKey = (a: Case, b: Case) => (key(a) < key(b) ? -1 : 1);

const golds = (name: string) =>
  join(import.meta.dirname, "contract", `http-${name}.json`);

const EVENTS = "GET /api/events :: a queued message";

/** Each golden file and its cases; the GETs are split to keep files small. */
const under = (prefix: string) => (c: Case) =>
  c.route.startsWith(`GET ${prefix}`);
const apart = ["agents", "evals", "skills", "workflows"];
const rest = (c: Case) => !apart.some((area) => under(`/api/${area}`)(c));
const groups = [
  { file: golds("get"), cases: reads.filter(rest), more: [EVENTS] },
  ...apart.map((area) => ({
    file: golds(`get-${area}`),
    cases: reads.filter(under(`/api/${area}`)),
    more: [] as string[],
  })),
  { file: golds("write"), cases: writes, more: [] },
  { file: golds("outside"), cases: outer, more: [] },
];

/** The writers use `JSON.stringify`; the repo's format is Biome's. */
function formatGoldens() {
  const dir = join(import.meta.dirname, "contract");
  execFileSync(
    join(import.meta.dirname, "..", "node_modules", ".bin", "biome"),
    [
      "format",
      "--write",
      ...readdirSync(dir)
        .filter((f) => f.endsWith(".json"))
        .map((f) => join(dir, f)),
    ],
    { stdio: "pipe" },
  );
}

// One world for every area: the seed script runs once per process.
let world: World;
beforeAll(async () => {
  world = await buildWorld();
}, 120_000);
afterAll(() => {
  world?.dispose();
  if (process.env.GOLDEN_RECORD === "1") formatGoldens();
});

describe("http", () => {
  async function answer1(c: Case) {
    const o = world.open(
      c.gateDenies
        ? {
            gate: {
              decide: async () => ({ decision: "deny", rule: "rules_error/0" }),
            },
          }
        : {},
    );
    try {
      await c.setup?.(o);
      const path = await resolve(c.path, o);
      const body =
        c.raw ??
        (c.body === undefined
          ? undefined
          : JSON.stringify(await resolve(c.body, o)));
      const res = await o.request(path, {
        method: c.route.split(" ")[0] as string,
        ...(body !== undefined && { body }),
        ...(c.headers && { headers: await resolve(c.headers, o) }),
      });
      const type = res.headers.get("content-type") ?? "";
      if (c.endless) {
        await res.body?.cancel();
        return world.mask({ status: res.status, type });
      }
      const got = type.includes("json") ? await res.json() : await res.text();
      const after = await c.after?.(o);
      return world.mask(
        {
          status: res.status,
          ...(!type.includes("json") && { type }),
          body: c.view && res.ok ? c.view(got) : got,
          ...(after !== undefined && { after }),
        },
        c.keep,
      );
    } finally {
      o.close();
    }
  }

  for (const { file, cases } of groups) {
    const check = golden(file);
    for (const c of [...cases].sort(byKey)) {
      it(key(c), async () => {
        const got = await answer1(c);
        check(key(c), got);
        const { status } = got as { status: number };
        // Else a mistake of the case itself would be recorded as the contract.
        if (REFUSED.has(key(c))) expect(status).toBeGreaterThanOrEqual(400);
        else if (!REFUSAL_NAME.test(c.name)) expect(status).toBeLessThan(400);
      });
    }
  }

  it("names no refusal that is not a case", () => {
    const asked = new Set([...reads, ...writes, ...outer].map(key));
    expect([...REFUSED].filter((k) => !asked.has(k))).toEqual([]);
  });

  // An open stream: what it sends once a message is queued.
  it(EVENTS, async () => {
    const o = world.open();
    try {
      const res = await o.request("/api/events");
      const reader = res.body?.getReader();
      if (!reader) throw new Error("no stream");
      await o.request("/api/messages", {
        method: "POST",
        body: '{"to":"lead","body":"Hello."}',
      });
      let text = "";
      while (!text.includes("message_queued")) {
        const { value, done } = await reader.read();
        if (done) break;
        text += new TextDecoder().decode(value);
      }
      await reader.cancel();
      golden(golds("get"))(
        EVENTS,
        world.mask({
          status: res.status,
          type: res.headers.get("content-type"),
          body: text.split("\n"),
        }),
      );
    } finally {
      o.close();
    }
  });

  const streamed = ["GET /api/events"];

  /** Routes with no case here, and why. */
  const leftOut = [
    // MCP's endpoints: test/contract/mcp.ts records them.
    "ALL /mcp",
    "ALL /mcp/external",
    // The page and its static files: they come from the web build, not from
    // a contract. This world has none.
    "GET /",
    "GET /favicon.svg",
    "GET /gate/:tab/:sub",
    "GET /assets/:name",
    // The page's deep links: each answers the same page.
    ...[
      "agents",
      "db",
      "evals",
      "gate",
      "memory",
      "metrics",
      "plugins",
      "tasks",
      "teams",
      "threads",
      "workflows",
    ].flatMap((view) => [`GET /${view}`, `GET /${view}/:id`]),
  ];

  it("has a case for every route, and no case for another", () => {
    const o = world.open();
    const routes = new Set(
      o.app.routes
        // `ALL /*` and the like are middleware, not routes.
        .filter((r) => r.method !== "ALL" || !r.path.includes("*"))
        .map((r) => `${r.method} ${r.path}`)
        .filter((r) => !leftOut.includes(r)),
    );
    o.close();
    const covered = new Set(
      [...reads, ...writes, ...outer].map((c) => c.route),
    );
    for (const r of streamed) covered.add(r);
    expect({
      withoutCase: [...routes].filter((r) => !covered.has(r)),
      noSuchRoute: [...covered].filter((r) => !routes.has(r)),
    }).toEqual({ withoutCase: [], noSuchRoute: [] });
  });

  it("keeps one golden entry per case, keys sorted", () => {
    for (const { file, cases, more } of groups) {
      const asked = [...cases.map(key), ...more].sort();
      let saved: Json = existsSync(file)
        ? (JSON.parse(readFileSync(file, "utf8")) as Json)
        : {};
      if (process.env.GOLDEN_RECORD === "1") {
        saved = Object.fromEntries(
          asked.filter((k) => k in saved).map((k) => [k, saved[k]]),
        );
        writeFileSync(file, `${JSON.stringify(saved, null, 2)}\n`);
      }
      expect(Object.keys(saved)).toEqual(asked);
    }
  });
});

mcpSuite(() => world);
cliSuite(() => world);

// Records how the six agent task tools (create_task, update_task, reply_task,
// cancel_task, get_task, list_tasks, ADR 0065, 0067, 0090) behave today, before
// they move out of src/core/app/tools.ts, src/core/app/chain/core-steps.ts,
// src/chain/legacy-execute.ts and src/adapters/swipl/facts.ts into a feature module.
// GOLDEN_RECORD=1 rewrites test/features/tasks-golden.json (then run pnpm
// format); otherwise any difference fails. Every entry point is reached
// through what stays: runTool, agentToolSpecs, the MCP endpoint, the
// dispatcher and src/core/app/task-service.ts. Random task ids become `<taskN>`.
import { join } from "node:path";
import { describe, it } from "vitest";
import { FsAgent as Agent } from "../../src/adapters/definitions/agents.ts";
import {
  cancelTask,
  createTask,
  replyTask,
} from "../../src/core/app/task-service.ts";
import { agentToolSpecs } from "../../src/core/app/tools.ts";
import { golden } from "./golden.ts";
import {
  type Call,
  inWorld,
  PATHS,
  TASK_TOOLS,
  type TasksWorld,
} from "./tasks-golden-helpers.ts";

const check = golden(join(import.meta.dirname, "tasks-golden.json"));

const create = (agent: string, input: string, extra = {}): Call => [
  "create_task",
  { agent, input, ...extra },
];

/** Bad arguments for each tool: the parse errors (case 3). */
const BAD: Call[] = [
  ["create_task", {}],
  ["create_task", { agent: "leaf" }],
  ["create_task", { agent: " ", input: "x" }],
  ["create_task", { agent: "leaf", input: " " }],
  ["create_task", { agent: "leaf", input: "x", workspace: "" }],
  ["create_task", { agent: "leaf", input: "x", workspace: 3 }],
  ["update_task", { state: "working", message: "x" }],
  ["update_task", { state: "completed" }],
  ["update_task", { state: "completed", message: " " }],
  ["reply_task", { task_id: "t_x" }],
  ["reply_task", { message: "a" }],
  ["reply_task", { task_id: " ", message: "a" }],
  ["cancel_task", {}],
  ["cancel_task", { task_id: 7 }],
  ["get_task", {}],
  ["get_task", { task_id: " " }],
  ["list_tasks", { open_only: "no" }],
  ["list_tasks", { all: 1 }],
];

/** Each guard denial (case 4): a scenario run in a fresh world per path. */
const GUARDS: [string, (w: TasksWorld, path: (typeof PATHS)[0]) => unknown][] =
  [
    [
      "depth",
      (w, p) => {
        w.seed("t_depth001", "stranger", "human");
        w.seed("t_depth002", "picky", "stranger", { parent: "t_depth001" });
        w.seed("t_depth003", "boss", "picky", { parent: "t_depth002" });
        return w.turn(p, "boss", "task:t_depth003", [
          create("leaf", "Too deep"),
        ]);
      },
    ],
    [
      "cycle",
      (w, p) => {
        w.seed("t_cycle001", "mid", "human");
        w.seed("t_cycle002", "boss", "mid", { parent: "t_cycle001" });
        return w.turn(p, "boss", "task:t_cycle002", [
          create("mid", "Back to you"),
        ]);
      },
    ],
    [
      "openInOneTurn",
      (w, p) =>
        w.turn(
          p,
          "boss",
          "t1",
          ["a", "b", "c", "d", "e"].map((x) => create("leaf", `Open ${x}`)),
        ),
    ],
    [
      "openAcrossTurns",
      async (w, p) => [
        await w.turn(
          p,
          "boss",
          "t1",
          ["a", "b", "c", "d"].map((x) => create("leaf", `Open ${x}`)),
        ),
        await w.turn(p, "boss", "t2", [create("leaf", "Open e")], false),
      ],
    ],
    [
      "budgetSpent",
      (w, p) => {
        w.seed("t_budget01", "boss", "human", { budgetUsd: 1, costUsd: 1 });
        return w.turn(
          p,
          "boss",
          "task:t_budget01",
          [create("leaf", "No money")],
          false,
        );
      },
    ],
    [
      "notAccepted",
      (w, p) => w.turn(p, "boss", "t1", [create("picky", "Not you")], false),
    ],
    [
      "updateOutsideTask",
      (w, p) =>
        w.turn(
          p,
          "boss",
          "t1",
          [["update_task", { state: "completed", message: "x" }]],
          false,
        ),
    ],
    [
      "toSelf",
      (w, p) => w.turn(p, "boss", "t1", [create("boss", "Myself")], false),
    ],
    [
      "getMissing",
      (w, p) =>
        w.turn(
          p,
          "boss",
          "t1",
          [["get_task", { task_id: "t_missing1" }]],
          false,
        ),
    ],
    [
      "badWorkspace",
      (w, p) => {
        w.repos();
        return w.turn(
          p,
          "boss",
          "t1",
          [
            create("coder", "In plain", { workspace: "plain" }),
            create("coder", "In nothing", { workspace: "missing/dir" }),
            create("coder", "In other", { workspace: "repos/other" }),
            create("leaf", "In a folder", { workspace: "repos/default" }),
          ],
          false,
        );
      },
    ],
  ];

describe("tasks golden (before the task tools become a feature module)", () => {
  it("1. the tool list and its order, native and agentbus", async () => {
    const got = await inWorld(async (w) => {
      const load = (id: string) =>
        agentToolSpecs(new Agent({ dir: join(w.agentsDir, id) }).load());
      return {
        native: {
          boss: load("boss").map((t) => t.name),
          coder: load("coder").map((t) => t.name),
        },
        agentbus: {
          boss: await w.busToolNames("boss"),
          coder: await w.busToolNames("coder"),
        },
        specs: load("boss").filter((t) => TASK_TOOLS.includes(t.name)),
      };
    });
    check("tools", got);
  });

  for (const path of PATHS) {
    it(`2. each task tool on the ${path} path`, async () => {
      const got = await inWorld(async (w) => {
        w.repos();
        const out: unknown[] = [];
        out.push(
          await w.turn(path, "boss", "t1", [
            create("leaf", "Leaf work"),
            create("team:squad", "Squad work"),
            create("coder", "Coder work", {
              workspace: "repos/allowed/one/src",
            }),
            create("coder", "Coder default"),
          ]),
        );
        const leafTask = w.taskId("Leaf work");
        const coderTask = w.taskId("Coder work");
        const leafThread = `task:${leafTask}`;
        out.push(
          await w.turn(path, "leaf", leafThread, [
            [
              "update_task",
              { state: "input-required", message: "Which file?" },
            ],
          ]),
        );
        out.push(
          await w.turn(path, "boss", "t1", [
            ["reply_task", { task_id: leafTask, message: "Use a.txt" }],
            ["get_task", { task_id: leafTask }],
            ["list_tasks", {}],
            ["list_tasks", { open_only: false }],
            ["list_tasks", { all: true }],
            ["cancel_task", { task_id: coderTask }],
          ]),
        );
        out.push(
          await w.turn(path, "leaf", leafThread, [
            ["update_task", { state: "completed", message: "Done it" }],
          ]),
        );
        out.push(
          await w.turn(
            path,
            "boss",
            "t1",
            [
              ["get_task", { task_id: leafTask }],
              ["list_tasks", { open_only: false }],
            ],
            false,
          ),
        );
        return { turns: out, tasks: w.allTasks() };
      });
      check(`tools.${path}`, got);
    });

    it(`3. bad arguments on the ${path} path`, async () => {
      const got = await inWorld((w) => w.turn(path, "boss", "t1", BAD, false));
      check(`bad.${path}`, got);
    });

    it(`4. guard denials on the ${path} path`, async () => {
      const got: Record<string, unknown> = {};
      for (const [name, run] of GUARDS) {
        got[name] = await inWorld(async (w) => run(w, path));
      }
      check(`guards.${path}`, got);
    });

    it(`5. a child's budget after open siblings' holds, ${path}`, async () => {
      const got = await inWorld(async (w) => {
        w.seed("t_parent01", "boss", "human", { budgetUsd: 10, costUsd: 1 });
        w.seed("t_sibling1", "leaf", "boss", {
          parent: "t_parent01",
          budgetUsd: 3,
          costUsd: 0.5,
        });
        const thread = "task:t_parent01";
        return [
          await w.turn(path, "boss", thread, [
            create("capped", "Capped work"),
            create("mid", "Mid work"),
            create("leaf", "Leaf work"),
          ]),
          await w.turn(path, "boss", thread, [create("leaf", "More")], false),
        ];
      });
      check(`budget.${path}`, got);
    });

    it(`7. reply and cancel down a three-level tree, ${path}`, async () => {
      const got = await inWorld(async (w) => {
        w.seed("t_root0001", "boss", "human");
        const root = "task:t_root0001";
        const out: unknown[] = [];
        out.push(await w.turn(path, "boss", root, [create("mid", "Middle")]));
        const mid = `task:${w.taskId("Middle")}`;
        out.push(await w.turn(path, "mid", mid, [create("leaf", "Bottom")]));
        const leaf = w.taskId("Bottom");
        const ask = ["update_task", { state: "input-required", message: "?" }];
        out.push(await w.turn(path, "leaf", `task:${leaf}`, [ask as Call]));
        const reply: Call = ["reply_task", { task_id: leaf, message: "Yes" }];
        const cancel: Call = ["cancel_task", { task_id: leaf }];
        const get: Call = ["get_task", { task_id: leaf }];
        out.push(await w.turn(path, "stranger", "t9", [reply, get], false));
        out.push(await w.turn(path, "boss", root, [reply, get]));
        out.push(await w.turn(path, "stranger", "t9", [cancel], false));
        out.push(await w.turn(path, "boss", root, [cancel]));
        return out;
      });
      check(`tree.${path}`, got);
    });
  }

  it("6. max_concurrent_tasks: 1 holds the second task until the first ends", async () => {
    const got = await inWorld(async (w) => {
      const created = await w.turn("native", "boss", "t1", [
        create("single", "First"),
        create("single", "Second"),
      ]);
      const ids = [w.taskId("First"), w.taskId("Second")];
      const dispatched = await w.dispatch("single", ids);
      return { created, ...dispatched, tasks: w.changed() };
    });
    check("concurrency", got);
  });

  it("8. cancelling a task cancels every open task below it", async () => {
    const got = await inWorld(async (w) => {
      const out: unknown[] = [];
      out.push(await w.turn("native", "boss", "t1", [create("mid", "Parent")]));
      const parent = w.taskId("Parent");
      out.push(
        await w.turn("native", "mid", `task:${parent}`, [
          // The capped child first: an uncapped one takes all that is left.
          create("capped", "Child two"),
          create("leaf", "Child one"),
        ]),
      );
      out.push(
        await w.turn("native", "leaf", `task:${w.taskId("Child one")}`, [
          create("stranger", "Grandchild"),
        ]),
      );
      out.push(
        await w.turn("native", "capped", `task:${w.taskId("Child two")}`, [
          ["update_task", { state: "completed", message: "Done early" }],
        ]),
      );
      out.push(
        await w.turn("native", "boss", "t1", [
          ["cancel_task", { task_id: parent }],
        ]),
      );
      return { turns: out, tasks: w.allTasks() };
    });
    check("cascade", got);
  });

  it("9. an outside caller through the task service", async () => {
    const got = await inWorld(async (w) => {
      const deps = w.serviceDeps();
      const desk = "external:desk" as const;
      const out: unknown[] = [];
      out.push(
        await w.service("create single", () =>
          createTask(deps, desk, { agent: "single", input: "Outside work" }),
        ),
      );
      out.push(
        await w.service("create leaf", () =>
          createTask(deps, desk, { agent: "leaf", input: "Not for you" }),
        ),
      );
      const id = w.taskId("Outside work");
      out.push(
        await w.turn("native", "single", `task:${id}`, [
          ["update_task", { state: "input-required", message: "Which tone?" }],
        ]),
      );
      out.push(
        await w.service("reply other", () =>
          replyTask(deps, "external:other", id, "Formal"),
        ),
      );
      out.push(
        await w.service("reply", () => replyTask(deps, desk, id, "Casual")),
      );
      out.push(
        await w.service("cancel other", () =>
          cancelTask(deps, "external:other", id),
        ),
      );
      out.push(await w.service("cancel", () => cancelTask(deps, desk, id)));
      return out;
    });
    check("service", got);
  });
});

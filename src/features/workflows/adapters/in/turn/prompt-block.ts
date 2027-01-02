// What the prompt of a turn says about workflow graphs
// (docs/plan/workflow-graphs/w5-agents.md, "What the prompt says"): a part that
// stays the same while nothing happens, and the open runs of the task.

import { oneLine } from "../../../../../core/shared/data-block.ts";
import { Task } from "../../../../../core/task/domain/model/task.ts";
import { recommendedShapes } from "../../../../../core/workflow/domain/model/recommended-shapes.ts";
import type {
  FeatureRepositories,
  FeatureUseCases,
  TurnBlocks,
} from "../../../../types.ts";
import { runLine } from "../../../domain/model/run-status.ts";
import { ListRunsQuery } from "../../../queries/list-runs/list-runs.query.ts";
import { ListShapesQuery } from "../../../queries/list-shapes/list-shapes.query.ts";
import { type Looking, requesterOf } from "./actor.args.ts";

const SHAPES = 12;
const RUNS = 10;

const INTRO = [
  "## Workflow graphs",
  "A job that needs more than one agent or step is a workflow, run with the tool `workflow`.",
  "Look for a shape that fits (`list`, then `get`), change one that nearly fits, or draw your own graph (`check`, then `start`). `help` is the guide.",
  "One agent and one step is a plain task (`create_task`). After `start`, end your turn: you are woken when something needs you, and at the end.",
];

const NOTHING = { standing: "", now: "" };

type Deps = {
  features: FeatureUseCases;
  tasks: Looking["tasks"];
  repositories: Pick<FeatureRepositories, "workflowRuns">;
  /** Which tools a turn lists; `ToolOfferReader` is one. */
  offers: {
    isOffered(tool: string, turn: { agent: string; thread: string }): boolean;
  };
};

export function workflowBlocks({
  features,
  tasks,
  repositories,
  offers,
}: Deps): TurnBlocks {
  return ({ spec, thread, memoryRoot }) => {
    if (!offers.isOffered("workflow", { agent: spec.id, thread })) {
      return NOTHING;
    }
    // A step's brief says all that its agent has to know.
    const own = Task.idOf(thread);
    if (own && repositories.workflowRuns.attemptOfTask(own)) return NOTHING;
    const by = requesterOf({
      tasks,
      features,
      trigger: { thread },
      spec,
      agent: { memoryRoot },
      thread: {},
    });
    return {
      standing: [...INTRO, ...shapeLines()].join("\n"),
      now: runLines(),
    };

    function shapeLines(): string[] {
      const found = features.shapes.list.execute(new ListShapesQuery(by.actor));
      // One that no longer reads cannot be started.
      const named = (spec.workflows ?? []).map((w) => w.name);
      const shown = recommendedShapes(found, spec.id, named)
        .filter((s) => s.parameters)
        .sort(
          (a, b) => a.name.localeCompare(b.name) || a.id.localeCompare(b.id),
        )
        .slice(0, SHAPES);
      const more = found.length - shown.length;
      return [
        ...(shown.length > 0 ? ["Recommended shapes:"] : []),
        ...shown.map(
          (s) =>
            `- \`${s.ref}\`: ${oneLine(s.title)}. ${oneLine(s.whenToUse, 200)}`,
        ),
        ...(more > 0 ? [`\`list\` shows ${more} more.`] : []),
      ];
    }

    function runLines(): string {
      const { task } = by;
      if (!task) return "";
      const agent = spec.id;
      const { runs } = features.runs.list.execute(
        new ListRunsQuery(agent, { task }, Number.MAX_SAFE_INTEGER, task),
      );
      const open = runs.filter((r) => r.status === "open");
      if (open.length === 0) return "";
      const more = open.length - RUNS;
      return [
        "## Open workflow runs",
        ...open.slice(0, RUNS).map((r) => runLine(r, { agent, task }, false)),
        ...(more > 0 ? [`and ${more} more.`] : []),
        '`workflow` (`action: "status"`, `run`) shows one whole.',
      ].join("\n");
    }
  };
}

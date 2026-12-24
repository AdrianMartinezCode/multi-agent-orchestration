// The evals service over the real stack (ADR 0162 §6): the task service and the
// gate of a server, git, trial folders under `<data>/evals/workspaces` and the
// case files of core and of every plugin. The CLI, the HTTP routes and the
// agentbus tools each build it from their `TaskServiceDeps`.
import { hostname } from "node:os";
import { join } from "node:path";
import { defaultWorktreesDir } from "../../../adapters/claude/instances.ts";
import type { TaskServiceDeps } from "../../../core/app/task-service.ts";
import type { Definitions } from "../../../ports/definitions.ts";
import { profileOf } from "../app/field.ts";
import { buildItem, isLabeller } from "../app/item.ts";
import { JUDGE_TARGET } from "../app/judge.ts";
import { createEvalsService, type EvalsService } from "../app/service.ts";
import type { Profile } from "../domain/profile.ts";
import type { EvalJudge } from "../ports/runner.ts";
import { type CaseLoad, type CaseSource, loadCases } from "./cases.ts";
import { casesAtOf } from "./cases-at.ts";
import { GitEvalGit } from "./eval-git.ts";
import { loadHoldout } from "./holdout.ts";
import { itemSource } from "./item-tool.ts";
import { loadProfiles } from "./profiles.ts";
import { loadRubrics } from "./rubrics.ts";
import { evalCommands, evalTasks } from "./runner-ports.ts";
import { GitWorkspaces } from "./workspaces.ts";

/**
 * Where case files are read from: core's folders, then each loaded plugin's with
 * its id, so a plugin agent's cases belong to `<plugin>.<name>` (ADR 0154, 0162 §9).
 */
export function caseSources(definitions: Definitions): CaseSource[] {
  return [
    { definitionsDir: definitions.root.definitionsDir },
    ...definitions.plugins().plugins.map((p) => ({
      definitionsDir: p.root.definitionsDir,
      plugin: p.manifest.id,
    })),
  ];
}

/**
 * Every case the runner may run: the repo's and plugins' suites, then the held-out
 * cases of `<serverRoot>/data/evals-holdout/`, which sit outside every checkout
 * (ADR 0167).
 */
export function loadAllCases(definitions: Definitions): CaseLoad {
  const repo = loadCases(caseSources(definitions));
  const held = loadHoldout(join(definitions.root.serverRoot, "data"));
  return {
    cases: [...repo.cases, ...held.cases],
    errors: [...repo.errors, ...held.errors],
  };
}

/** Judge tasks at once when neither the deps nor a server say; the default of `serve --parallel`. */
const DEFAULT_JUDGE_PARALLEL = 4;

let serverParallel: number | undefined;

/** Records how many turns the server runs at once, so the judge sample uses no more (ADR 0168 §7); undefined clears it. */
export function setServerParallel(n: number | undefined): void {
  serverParallel = n;
}

const usable = (n: number | undefined): n is number =>
  n !== undefined && Number.isInteger(n) && n >= 1;

/** The judge tasks to run at once: the deps' limit, else the server's, else 4. */
export function judgeParallel(deps: { parallel?: number }): number {
  if (usable(deps.parallel)) return deps.parallel;
  return usable(serverParallel) ? serverParallel : DEFAULT_JUDGE_PARALLEL;
}

export function evalsService(deps: TaskServiceDeps): EvalsService {
  const { definitions } = deps;
  const { serverRoot, definitionsDir } = definitions.root;
  return createEvalsService({
    store: deps.store.evals,
    clock: deps.clock,
    ids: deps.ids,
    git: new GitEvalGit(),
    workspaces: new GitWorkspaces(
      join(serverRoot, "data", "evals", "workspaces"),
      join(definitionsDir, "evals", "fixtures"),
    ),
    tasks: evalTasks(
      deps,
      deps.worktreesDir ?? defaultWorktreesDir(definitions.agentsDir),
    ),
    commands: evalCommands(deps.gate),
    proc: { pid: process.pid, host: hostname() },
    // Read on each run, so an edited case applies at once.
    cases: () => loadAllCases(definitions).cases,
    // The cases of a git ref of this repository, for `run_eval(..., ref)` (ADR 0168 §2).
    casesAt: casesAtOf(definitionsDir),
    judge: evalJudge(definitions, deps.store),
    profile: profileLookup(definitions),
    labeller: (agent) => isLabeller(agent, definitions.spec(agent)),
    parallel: judgeParallel(deps),
  });
}

/** The eval profile of an agent, from `evals/profiles/`; the profile files are read once per service. */
function profileLookup(definitions: Definitions) {
  let loaded: Profile[] | undefined;
  return (agent: string): Profile | null => {
    const spec = definitions.spec(agent);
    if (!spec) return null;
    loaded ??= loadProfiles(definitions.agentsDir).profiles;
    const name = profileOf(spec);
    return loaded.find((p) => p.name === name) ?? null;
  };
}

/** The rubrics of `evals/rubrics/` and the model `eval-judge` is set to, both read on each call so an edit applies at once. */
function evalJudge(
  definitions: Definitions,
  store: TaskServiceDeps["store"],
): EvalJudge {
  const dir = definitions.root.definitionsDir;
  return {
    rubric: (name) => loadRubrics(dir).rubrics.get(name) ?? null,
    model: () => definitions.spec(JUDGE_TARGET)?.model ?? "unknown",
    item: (taskId, rubric) =>
      buildItem(itemSource(store, definitions), `${taskId}:${rubric}`),
  };
}

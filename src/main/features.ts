import { join } from "node:path";
import { RegistryTaskHoldReader } from "../adapters/out/registry/registry-task-hold.reader.ts";
import { SqliteUnitOfWork } from "../adapters/out/sqlite/sqlite-unit-of-work.ts";
import { commonFields } from "../core/agent/domain/model/agent-fields.ts";
import { coreOnlyKeys } from "../core/agent/domain/model/plugin-agent.ts";
import type { GrantApprovalPort } from "../core/approval/ports/in/grant-approval.port.ts";
import type { ListPendingApprovalsPort } from "../core/approval/ports/in/list-pending-approvals.port.ts";
import type { ListRejectedApprovalsPort } from "../core/approval/ports/in/list-rejected-approvals.port.ts";
import type { EntityDeps } from "../core/engine/entity-use-cases.ts";
import type { ActionPolicy } from "../core/gate/ports/out/action.policy.ts";
import type { AnnounceEndedThreadsPort } from "../core/message/ports/in/announce-ended-threads.port.ts";
import type { FindMessagePort } from "../core/message/ports/in/find-message.port.ts";
import type { SendMessagePort } from "../core/message/ports/in/send-message.port.ts";
import { ListThreadMessagesUseCase } from "../core/message/queries/list-thread-messages/list-thread-messages.use-case.ts";
import type { PluginRoots } from "../core/plugin/domain/model/plugin-root.ts";
import type { Clock } from "../core/shared/clock.ts";
import type { EventPublisher } from "../core/shared/event.publisher.ts";
import type { IdGenerator } from "../core/shared/id.generator.ts";
import type { ApplyTaskChangesPort } from "../core/task/ports/in/apply-task-changes.port.ts";
import type { CancelTaskPort } from "../core/task/ports/in/cancel-task.port.ts";
import type { ChargeTaskPort } from "../core/task/ports/in/charge-task.port.ts";
import type { CreateTaskPort } from "../core/task/ports/in/create-task.port.ts";
import type { FindTaskChainPort } from "../core/task/ports/in/find-task-chain.port.ts";
import type { FindThreadTaskPort } from "../core/task/ports/in/find-thread-task.port.ts";
import type { GetTaskPort } from "../core/task/ports/in/get-task.port.ts";
import type { ListLatestTaskEventsPort } from "../core/task/ports/in/list-latest-task-events.port.ts";
import type { ListRecentTasksPort } from "../core/task/ports/in/list-recent-tasks.port.ts";
import type { ListSubtasksPort } from "../core/task/ports/in/list-subtasks.port.ts";
import type { ListTaskEventsOfTypePort } from "../core/task/ports/in/list-task-events-of-type.port.ts";
import type { ListTasksPort } from "../core/task/ports/in/list-tasks.port.ts";
import type { RecordTaskEventPort } from "../core/task/ports/in/record-task-event.port.ts";
import type { WaitForTaskPort } from "../core/task/ports/in/wait-for-task.port.ts";
import type { TaskRepository } from "../core/task/ports/out/task.repository.ts";
import { ListOpenedTasksUseCase } from "../core/task/queries/list-opened-tasks/list-opened-tasks.use-case.ts";
import { installFeatures } from "../features/adapter-registry.ts";
import { ThreadRunningTurnsReader } from "../features/channels/adapters/out/message/thread-running-turns.reader.ts";
import { channelModule } from "../features/channels/index.ts";
import { WorkflowsInvestigationRunGateway } from "../features/evals/adapters/out/workflows/workflows-investigation-run.gateway.ts";
import { evalsModule } from "../features/evals/index.ts";
import { feedbackModule } from "../features/feedback/index.ts";
import type { NoteReviewerGateway } from "../features/feedback/ports/out/note-reviewer.gateway.ts";
import type { ReactionReaderGateway } from "../features/feedback/ports/out/reaction-reader.gateway.ts";
import { ClaudePersonalNotesReader } from "../features/memory/adapters/out/fs/claude-personal-notes.reader.ts";
import { FsMemoryFolderRepository } from "../features/memory/adapters/out/fs/fs-memory-folder.repository.ts";
import { FsTopicRepository } from "../features/memory/adapters/out/fs/fs-topic.repository.ts";
import { GitProjectRepoReader } from "../features/memory/adapters/out/git/git-project-repo.reader.ts";
import { memoryModule } from "../features/memory/index.ts";
import { planModule } from "../features/plans/index.ts";
import { FsCoreAgentReader } from "../features/plugins/adapters/out/fs/fs-core-agent.reader.ts";
import { FsPluginEntryRepository } from "../features/plugins/adapters/out/fs/fs-plugin-entry.repository.ts";
import { PublishingPluginEntryRepository } from "../features/plugins/adapters/out/fs/publishing-plugin-entry.repository.ts";
import { GitPluginLandingGateway } from "../features/plugins/adapters/out/git/git-plugin-landing.gateway.ts";
import {
  type PluginModuleDeps,
  pluginModule,
} from "../features/plugins/index.ts";
import type { ListLoadableRootsPort } from "../features/plugins/ports/in/list-loadable-roots.port.ts";
import type { PluginWorkflowReader } from "../features/plugins/ports/out/plugin-workflow.reader.ts";
import { registry as installed } from "../features/registry.ts";
import { skillModule } from "../features/skills/skill.module.ts";
import type {
  FeatureRepositories,
  FeatureUseCases,
} from "../features/types.ts";
import { PublishingRunRepository } from "../features/workflows/adapters/out/core/publishing-run.repository.ts";
import { ReadPluginShapesQuery } from "../features/workflows/queries/read-plugin-shapes/read-plugin-shapes.query.ts";
import { runModule } from "../features/workflows/run.module.ts";
import { shapeModule } from "../features/workflows/shape.module.ts";
import { FEATURES, MEMORY_READS } from "./feature-list.ts";
import { diskPluginSource, pluginRootModule } from "./plugin-root.module.ts";
import type { RunEnginePorts } from "./run-engine.module.ts";

/**
 * Installs the features. Each entry calls it once: `main/cli.ts` and
 * `startStack`; calling it again is harmless.
 */
export function wireFeatures(): void {
  installFeatures(FEATURES);
}

/** What the features' use cases are built from. */
export type FeatureUseCasesDeps = EntityDeps & {
  /** The features' repositories and what their units of work open on. */
  store: ConstructorParameters<typeof SqliteUnitOfWork>[0] &
    FeatureRepositories & { tasks: Pick<TaskRepository, "openedFrom"> };
  clock: Clock;
  ids: IdGenerator;
  events?: EventPublisher | undefined;
  /** Where agents' notes live; the default `data/memory` when unset. */
  memoryRoot?: string;
  /** The plugin registry file; none means this server has no registry. */
  pluginsFile?: string;
  findTaskChain: FindTaskChainPort;
  findThreadTask: FindThreadTaskPort;
  listRecentTasks: ListRecentTasksPort;
  listSubtasks: ListSubtasksPort;
  listTaskEventsOfType: ListTaskEventsOfTypePort;
  recordTaskEvent: RecordTaskEventPort;
  listTasks: ListTasksPort;
  applyTaskChanges: ApplyTaskChangesPort;
  announceEndedThreads: AnnounceEndedThreadsPort;
  /** The one `main` already built for `pluginsFile`; built here when it has none. */
  listLoadableRoots?: ListLoadableRootsPort;
  /** The plugins the server loads, whose shapes it syncs. */
  pluginRoots?: PluginRoots | undefined;
  getTask: GetTaskPort;
  createTask: CreateTaskPort;
  chargeTask: ChargeTaskPort;
  listLatestTaskEvents: ListLatestTaskEventsPort;
  listPendingApprovals: ListPendingApprovalsPort;
  grantApproval: GrantApprovalPort;
  listRejectedApprovals: ListRejectedApprovalsPort;
  /** Only a started server gives these two: they reach the `claude` command. */
  reactionReader?: ReactionReaderGateway | undefined;
  noteReviewer?: NoteReviewerGateway | undefined;
  /** What evals starts, waits for and stops tasks with (ADR 0162). */
  cancelTask: CancelTaskPort;
  waitForTask: WaitForTaskPort;
  sendMessage: SendMessagePort;
  findMessage: FindMessagePort;
  gate: Pick<ActionPolicy, "decide">;
  /** The folder of the agents' instance worktrees when it is not the default. */
  worktreesDir?: string | undefined;
  /** Turns the server runs at once, when this process is the server. */
  parallel?: number | undefined;
  /** What the engine of workflow runs takes from the core. */
  runEngine: RunEnginePorts;
  /** Above this a workflow run needs an approval; $10 when unset. */
  runApprovalLimitUsd?: number | undefined;
  /** Who the server offers the `workflow` tool to; nobody when unset. */
  offersWorkflowTool?: ((agent: string) => boolean) | undefined;
};

/** The workflows of a plugin repo as the plugins feature shows them. */
const pluginWorkflows = (
  shapes: FeatureUseCases["shapes"],
): PluginWorkflowReader => ({
  of: (repo) =>
    shapes.readPlugins
      .execute(new ReadPluginShapesQuery(repo))
      .flatMap((plugin) =>
        plugin.files.map((file) => ({
          name: file.name,
          shape: "draft" in file ? file.ref : null,
          path: file.path,
          problems: "problems" in file ? file.problems : [],
        })),
      ),
});

function pluginUseCases(
  deps: FeatureUseCasesDeps,
  workflows: PluginWorkflowReader,
) {
  const { pluginsFile, events, projectRoot } = deps;
  const { serverRoot, definitionsDir } = projectRoot;
  const coreAgentsDir = join(definitionsDir, "agents");
  let registry: PluginModuleDeps["registry"] = null;
  if (pluginsFile !== undefined) {
    const file = new FsPluginEntryRepository(pluginsFile);
    registry = {
      entries: events
        ? new PublishingPluginEntryRepository(file, events)
        : file,
      listLoadableRoots:
        deps.listLoadableRoots ??
        pluginRootModule({ file: pluginsFile, serverRoot }).listLoadableRoots,
    };
  }
  return pluginModule({
    registry,
    source: diskPluginSource(coreAgentsDir),
    landing: new GitPluginLandingGateway(),
    coreAgents: new FsCoreAgentReader(coreAgentsDir),
    coreOnlyKeys: coreOnlyKeys(commonFields([...installed.fields.values()])),
    serverRoot,
    clock: deps.clock,
    events,
    workflows,
    unitOfWork: new SqliteUnitOfWork(deps.store),
    listTasks: deps.listTasks,
    applyTaskChanges: deps.applyTaskChanges,
    announceEndedThreads: deps.announceEndedThreads,
    recordTaskEvent: deps.recordTaskEvent,
    listTaskEventsOfType: deps.listTaskEventsOfType,
  });
}

/** The use cases of every feature, built once per process and by hand. */
export function featureUseCases(deps: FeatureUseCasesDeps): FeatureUseCases {
  const { store, agents } = deps;
  const unitOfWork = new SqliteUnitOfWork(store);
  const memory = memoryModule({
    topics: new FsTopicRepository(),
    personalNotes: new ClaudePersonalNotesReader(),
    projectRepos: new GitProjectRepoReader(),
    folders: new FsMemoryFolderRepository(),
    noteChanges: store.memoryChanges,
    feedback: store.feedback,
    unitOfWork,
    checkAgentExists: agents.exists,
    listAgentListings: agents.listListings,
    findThreadTask: deps.findThreadTask,
    listRecentTasks: deps.listRecentTasks,
    findMessage: deps.findMessage,
    agentsDir: deps.agentsDir,
    getAgentMemory: MEMORY_READS.getAgentMemory,
    ids: deps.ids,
    clock: deps.clock,
  });
  const shapes = shapeModule({
    shapes: store.shapes,
    runs: store.workflowRuns,
    listAgents: agents.list,
    listTeams: agents.listTeams,
    unitOfWork,
    ids: deps.ids,
    clock: deps.clock,
    pluginRoots: deps.pluginRoots,
    agentsDir: deps.agentsDir,
  });
  const runs = runModule({
    ...deps.runEngine,
    runs: deps.events
      ? new PublishingRunRepository(store.workflowRuns, deps.events)
      : store.workflowRuns,
    shapes: store.shapes,
    findAgent: agents.find,
    listAgents: agents.list,
    listTeams: agents.listTeams,
    findTaskChain: deps.findTaskChain,
    findMessage: deps.findMessage,
    listOpenedTasks: new ListOpenedTasksUseCase(store.tasks),
    listTaskEventsOfType: deps.listTaskEventsOfType,
    applyTaskChanges: deps.applyTaskChanges,
    announceEndedThreads: deps.announceEndedThreads,
    sendMessage: deps.sendMessage,
    events: deps.events,
    unitOfWork,
    ids: deps.ids,
    clock: deps.clock,
    otherHolds: new RegistryTaskHoldReader(store, "workflows"),
    approvalLimitUsd: deps.runApprovalLimitUsd,
  });
  return {
    channels: channelModule({
      ...deps,
      listTeams: agents.listTeams,
      checkAgentExists: agents.exists,
      turns: new ThreadRunningTurnsReader(
        new ListThreadMessagesUseCase(deps.runEngine.threads),
      ),
      // `channel: false` of a team.md or agent.md is read from C2 on.
      settings: { takesPart: () => true, opensChannel: () => true },
    }),
    plans: planModule(deps),
    plugins: pluginUseCases(deps, pluginWorkflows(shapes)),
    memory,
    shapes,
    runs,
    skills: skillModule({
      skills: store.skills,
      listAgentListings: agents.listListings,
      definitionsDir: deps.projectRoot.definitionsDir,
      ids: deps.ids,
      clock: deps.clock,
    }),
    feedback: feedbackModule({
      ...deps,
      feedback: store.feedback,
      reactionSettings: store.reactionSettings,
      reactionReads: store.reactionReads,
      findAgent: agents.find,
      listAgentSpecs: agents.listSpecs,
      rememberNote: memory.rememberNote,
      forgetNote: memory.forgetNote,
      listScopeTopics: memory.listScopeTopics,
      unitOfWork,
    }),
    evals: evalsModule({
      ...deps,
      investigationRun:
        deps.offersWorkflowTool &&
        new WorkflowsInvestigationRunGateway(
          runs.start,
          unitOfWork,
          deps.offersWorkflowTool,
          (line) => console.error(line),
        ),
      evalRuns: store.evalRuns,
      evalTasks: store.evalTasks,
      evalLabels: store.evalLabels,
      judgedItems: store.judgedItems,
      judgeTasks: store.judgeTasks,
      judgeWeeks: store.judgeWeeks,
      evalReports: store.evalReports,
      evalFindings: store.evalFindings,
      evalProposals: store.evalProposals,
      labelJobs: store.labelJobs,
      scorecardFacts: store.scorecardFacts,
      findAgent: agents.find,
      listAgentSpecs: agents.listSpecs,
      loadTeams: agents.loadTeams,
      unitOfWork,
    }),
  };
}

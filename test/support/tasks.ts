// The task use cases as `main` wires them, for tests. Give it the same `events`
// the class under test gets, or what the use cases announce is lost.

import { EventBus } from "../../src/adapters/out/memory/event-bus.ts";
import { SqliteUnitOfWork } from "../../src/adapters/out/sqlite/sqlite-unit-of-work.ts";
import { systemIds } from "../../src/adapters/out/system/ids.ts";
import { systemClock } from "../../src/adapters/out/system/system-clock.ts";
import { DecideApprovalCommand } from "../../src/core/approval/commands/decide-approval/decide-approval.command.ts";
import { DecideApprovalUseCase } from "../../src/core/approval/commands/decide-approval/decide-approval.use-case.ts";
import { CancelThreadCommand } from "../../src/core/engine/cancel-thread/cancel-thread.command.ts";
import {
  CommitTurnCommand,
  type TurnCommit,
} from "../../src/core/engine/commit-turn/commit-turn.command.ts";
import type {
  ApprovalUseCases,
  EntityDeps,
} from "../../src/core/engine/entity-use-cases.ts";
import { ReleaseTurnCommand } from "../../src/core/engine/release-turn/release-turn.command.ts";
import { ReleaseTurnUseCase } from "../../src/core/engine/release-turn/release-turn.use-case.ts";
import type { RunningTurnRegistry } from "../../src/core/engine/running-turn.registry.ts";
import type { EffectSink } from "../../src/core/engine/tool-call/interceptor.ts";
import type { AuthorizeActionPort } from "../../src/core/gate/ports/in/authorize-action.port.ts";
import type { Message } from "../../src/core/message/domain/model/message.ts";
import { FindMessageUseCase } from "../../src/core/message/queries/find-message/find-message.use-case.ts";
import type { PluginRoots } from "../../src/core/plugin/domain/model/plugin-root.ts";
import { CheckAnswerTrustUseCase } from "../../src/core/question/queries/check-answer-trust/check-answer-trust.use-case.ts";
import type { Caller } from "../../src/core/shared/caller.ts";
import type { Clock } from "../../src/core/shared/clock.ts";
import type { EventPublisher } from "../../src/core/shared/event.publisher.ts";
import type { EventSubscriber } from "../../src/core/shared/event.subscriber.ts";
import type { IdGenerator } from "../../src/core/shared/id.generator.ts";
import { ApplyTaskChangesCommand } from "../../src/core/task/commands/apply-task-changes/apply-task-changes.command.ts";
import { CancelTaskCommand } from "../../src/core/task/commands/cancel-task/cancel-task.command.ts";
import { ChargeTaskUseCase } from "../../src/core/task/commands/charge-task/charge-task.use-case.ts";
import { CreateTaskCommand } from "../../src/core/task/commands/create-task/create-task.command.ts";
import { RecordTaskEventUseCase } from "../../src/core/task/commands/record-task-event/record-task-event.use-case.ts";
import { RecordTaskToolCallCommand } from "../../src/core/task/commands/record-task-tool-call/record-task-tool-call.command.ts";
import { ReplyTaskCommand } from "../../src/core/task/commands/reply-task/reply-task.command.ts";
import type { TaskChange } from "../../src/core/task/domain/model/task-change.ts";
import type { CreateTaskPort } from "../../src/core/task/ports/in/create-task.port.ts";
import type { TaskBranchReader } from "../../src/core/task/ports/out/task-branch.reader.ts";
import { GetLatestCursorUseCase } from "../../src/core/task/queries/get-latest-cursor/get-latest-cursor.use-case.ts";
import { ListLatestTaskEventsUseCase } from "../../src/core/task/queries/list-latest-task-events/list-latest-task-events.use-case.ts";
import { ListTasksUseCase } from "../../src/core/task/queries/list-tasks/list-tasks.use-case.ts";
import type { FeatureDeps } from "../../src/features/feature-deps.ts";
import type { NoteReviewerGateway } from "../../src/features/feedback/ports/out/note-reviewer.gateway.ts";
import type { FeatureUseCases } from "../../src/features/types.ts";
import { SyncPluginShapesCommand } from "../../src/features/workflows/commands/sync-plugin-shapes/sync-plugin-shapes.command.ts";
import { agentModule } from "../../src/main/agent.module.ts";
import { approvalModule } from "../../src/main/approval.module.ts";
import {
  type CancellingModule,
  cancellingModule,
  type EngineModule,
  engineModule,
} from "../../src/main/engine.module.ts";
import { externalCallerModule } from "../../src/main/external-caller.module.ts";
import { featureUseCases } from "../../src/main/features.ts";
import { gateModule } from "../../src/main/gate.module.ts";
import {
  type MessageEntries,
  messageEntries,
  messageModule,
} from "../../src/main/message.module.ts";
import {
  type QuestionModule,
  questionModule,
} from "../../src/main/question.module.ts";
import { readsModule } from "../../src/main/reads.module.ts";
import type { Repositories } from "../../src/main/repositories.ts";
import {
  type RunEnginePorts,
  runEngineModule,
} from "../../src/main/run-engine.module.ts";
import {
  type SubscriptionModule,
  subscriptionModule,
} from "../../src/main/subscription.module.ts";
import { type TaskModule, taskModule } from "../../src/main/task.module.ts";
import {
  type TaskLifecycleModule,
  taskLifecycleModule,
} from "../../src/main/task-lifecycle.module.ts";
import { workflowModule } from "../../src/main/workflow.module.ts";
import { projectDeps, type TestProject } from "./agents.ts";

/** The message module over `store`, as `main` wires it. */
const messagesOf = (
  store: Repositories,
  events: EventPublisher,
  clock: Clock,
  ids: IdGenerator,
  reads = readsModule(store),
) => messageModule({ store, reads, events, clock, ids });

export const taskPorts = (
  store: Repositories,
  events: EventPublisher = new EventBus(),
  clock: Clock = systemClock,
  // Without one, the module's own: no test of the rest names a branch.
  taskBranches?: TaskBranchReader,
): TaskLifecycleModule &
  QuestionModule &
  EngineModule &
  CancellingModule & { events: EventPublisher } => {
  const reads = readsModule(store);
  const message = messagesOf(store, events, clock, systemIds, reads);
  const externalCallers = externalCallerModule({
    store,
    clock,
    ids: systemIds,
  });
  const tasks = {
    ...taskLifecycleModule({
      store,
      reads,
      events,
      clock,
      message,
      ...(taskBranches && { taskBranches }),
    }),
    ...questionModule({
      store,
      reads,
      events,
      clock,
      message,
      externalCallers,
    }),
  };
  return {
    ...tasks,
    ...engineModule({ ...tasks, store, events }),
    ...cancellingModule({ ...tasks, store, events }),
    events,
  };
};

/** `port`, recording in `sink` each action it allowed: the caller applies it next. */
export const recordingEffects = (
  port: AuthorizeActionPort,
  sink: EffectSink,
): AuthorizeActionPort => ({
  execute: async (command) => {
    await port.execute(command);
    sink.push({ kind: command.action.kind });
  },
});

/** Every task use case over `deps`, as `main` wires them. */
export const taskApi = ({
  events = new EventBus(),
  gate,
  effects,
  project,
  cancels,
  ...deps
}: Omit<
  Parameters<typeof taskModule>[0],
  | "lifecycle"
  | "events"
  | "store"
  | "authorizeAction"
  | "listAgents"
  | "resolveTaskTarget"
  | "findAgent"
  | "projectRoot"
> &
  Omit<Parameters<typeof gateModule>[0], "store"> & {
    project: TestProject;
    store: Repositories;
    events?: EventPublisher | undefined;
    /** Records an effect for each action the gate allowed. */
    effects?: EffectSink | undefined;
    /** The running turns a cancel stops. */
    cancels?: RunningTurnRegistry | undefined;
  }): TaskModule & QuestionModule & EngineModule & CancellingModule => {
  const lifecycle = taskPorts(deps.store, events, deps.clock);
  const agents = agentModule(project);
  const { authorizeAction } = gateModule({ gate, store: deps.store });
  const tasks = {
    ...taskModule({
      ...deps,
      authorizeAction: effects
        ? recordingEffects(authorizeAction, effects)
        : authorizeAction,
      listAgents: agents.list,
      resolveTaskTarget: agents.resolveTaskTarget,
      findAgent: agents.find,
      projectRoot: project.root,
      events,
      lifecycle,
    }),
    answerQuestion: lifecycle.answerQuestion,
    askQuestions: lifecycle.askQuestions,
    findQuestion: lifecycle.findQuestion,
    withdrawQuestion: lifecycle.withdrawQuestion,
    findQuietQuestion: lifecycle.findQuietQuestion,
    withdrawTaskQuestion: lifecycle.withdrawTaskQuestion,
    confirmAnswer: lifecycle.confirmAnswer,
    relayAnswer: lifecycle.relayAnswer,
    checkAnswerTrust: lifecycle.checkAnswerTrust,
    listPendingQuestions: lifecycle.listPendingQuestions,
  };
  const { store } = deps;
  return {
    ...tasks,
    ...engineModule({ ...tasks, store, events }),
    ...cancellingModule({ ...lifecycle, store, cancels }),
  };
};

/** Ends a turn as a runner does, with the use case `main` wires. */
export const commitTurn = (
  store: Parameters<typeof engineModule>[0]["store"],
  turn: TurnCommit,
  tasks: Omit<Parameters<typeof engineModule>[0], "store" | "events">,
  events?: EventPublisher,
) =>
  engineModule({ ...tasks, store, events }).commitTurn.execute(
    new CommitTurnCommand(turn),
  );

/** Cancels a thread with the use case `main` wires; `cancels` are its running turns. */
export const cancelThread = (
  {
    store,
    tasks,
    cancels,
  }: {
    store: Parameters<typeof cancellingModule>[0]["store"];
    tasks: Omit<Parameters<typeof cancellingModule>[0], "store" | "cancels">;
    cancels?: RunningTurnRegistry;
  },
  thread: string,
) =>
  cancellingModule({ ...tasks, store, cancels }).cancelThread.execute(
    new CancelThreadCommand(thread),
  );

/** Ends a turn that did not commit, as a runner does. */
export const releaseOrCancelled = (
  store: ConstructorParameters<typeof SqliteUnitOfWork>[0] &
    ConstructorParameters<typeof ReleaseTurnUseCase>[1],
  message: Message,
  error: string,
  opts: { timedOut?: boolean } = {},
) =>
  new ReleaseTurnUseCase(new SqliteUnitOfWork(store), store).execute(
    new ReleaseTurnCommand(message, error, opts.timedOut),
  );

/** The outside caller's use cases, as `main` wires them. */
export const externalCallerApi = (
  store: Repositories,
  clock: Clock = systemClock,
  ids: IdGenerator = systemIds,
) => externalCallerModule({ store, clock, ids });

/** The subscription's use cases, as `main` wires them. */
export const subscriptionsApi = (
  store: Repositories,
  checkAgentExists: EntityDeps["agents"]["exists"],
  clock: Clock = systemClock,
  // Only `create_task` asks it: a test of the rest gives none.
  createTask: TaskModule["createTask"] = {
    execute: () => Promise.reject(new Error("no create-task in this test")),
  },
) =>
  subscriptionModule({
    ...readsModule(store),
    store,
    clock,
    checkAgentExists,
    createTask,
    getLatestCursor: new GetLatestCursorUseCase(store.tasks),
    listTasks: new ListTasksUseCase(store.tasks),
    checkAnswerTrust: new CheckAnswerTrustUseCase(
      externalCallerApi(store).find,
    ),
  });

/** The approval use cases, as `main` wires them; same `events` as `taskPorts`. */
export const approvalApi = ({
  store,
  events = new EventBus(),
  clock = systemClock,
  ids = systemIds,
}: {
  store: Repositories;
  events?: EventPublisher | undefined;
  clock?: Clock;
  ids?: IdGenerator;
}): ApprovalUseCases => {
  const reads = readsModule(store);
  return approvalModule({
    store,
    reads,
    events,
    clock,
    ids,
    message: messagesOf(store, events, clock, ids, reads),
    externalCallers: externalCallerModule({ store, clock, ids }),
  });
};

/** What the app's entry points ask about messages, as `main` wires it. */
export const messageApi = ({
  store,
  events,
  clock,
  ids,
  agents,
  agentsDir,
}: {
  store: Repositories;
  events: EventPublisher;
  clock: Clock;
  ids: IdGenerator;
  agents: EntityDeps["agents"];
  agentsDir: string;
}): MessageEntries => {
  return messageEntries({
    message: messagesOf(store, events, clock, ids),
    store,
    agents,
    agentsDir,
    events,
    ids,
  });
};

/** Decides an approval as an entry point does; `tasks` ends an ended thread. */
export const decideApproval = (
  {
    store,
    tasks,
    events = new EventBus(),
  }: {
    store: Repositories;
    tasks?: Pick<
      FeatureDeps["tasks"],
      "dismissStaleWaits" | "announceEndedThreads"
    >;
    events?: EventPublisher | undefined;
  },
  id: string,
  approve: boolean,
  reason?: string,
  by: Caller = "human",
) => {
  const all = store;
  const message = messagesOf(all, events, systemClock, systemIds);
  const ended = tasks ?? message;
  const { checkGrant, list } = approvalApi({ store, events });
  return new DecideApprovalUseCase(
    all.approvals,
    message.findMessage,
    message.sendMessage,
    new SqliteUnitOfWork(all),
    ended.dismissStaleWaits,
    ended.announceEndedThreads,
    systemClock,
    events,
    checkGrant,
    list,
  ).execute(new DecideApprovalCommand(by, id, approve, reason));
};

/** The two task ports a feature cancels through. */
export const cancellingPorts = (
  store: Repositories,
  events?: EventPublisher,
) => {
  const { applyTaskChanges, announceEndedThreads } = taskPorts(store, events);
  return { applyTaskChanges, announceEndedThreads };
};

/** The use cases of every feature over `store`, as `main` builds them. */
export const featuresApi = ({
  store,
  project,
  memoryRoot,
  pluginsFile,
  pluginRoots,
  noteReviewer,
  createTask = {
    // No gate here, so nothing may start a task unless the test says how.
    execute: () => Promise.reject(new Error("featuresApi starts no task")),
  },
}: {
  store: Repositories;
  project: TestProject;
  memoryRoot?: string;
  pluginsFile?: string;
  /** The plugins whose shapes `shapes.syncPlugins` stores. */
  pluginRoots?: PluginRoots;
  createTask?: CreateTaskPort;
  noteReviewer?: NoteReviewerGateway | undefined;
}): FeatureUseCases =>
  featureUseCases({
    ...(pluginsFile !== undefined && { pluginsFile }),
    pluginRoots,
    store,
    ...projectDeps(project),
    clock: systemClock,
    ids: systemIds,
    ...readsModule(store),
    recordTaskEvent: new RecordTaskEventUseCase(store.tasks),
    listTasks: new ListTasksUseCase(store.tasks),
    ...cancellingPorts(store),
    createTask,
    noteReviewer,
    ...noTaskWork,
    runEngine: { ...noRunEngine, threads: store },
    findMessage: new FindMessageUseCase(store),
    gate: {
      decide: () => Promise.reject(new Error("featuresApi has no gate")),
    },
    chargeTask: chargeTaskApi(store),
    listLatestTaskEvents: new ListLatestTaskEventsUseCase(store.tasks),
    grantApproval: approvalApi({
      store,
      events: new EventBus(),
      clock: systemClock,
      ids: systemIds,
    }).grant,
    listRejectedApprovals: approvalApi({
      store,
      events: new EventBus(),
      clock: systemClock,
      ids: systemIds,
    }).listRejected,
    ...(memoryRoot !== undefined && { memoryRoot }),
  });

/** Stores the shapes of `plugins`, as a server does when it starts. */
export function syncPluginShapes(
  store: Repositories,
  project: TestProject,
  plugins: PluginRoots,
): void {
  featuresApi({
    store,
    project,
    pluginRoots: plugins,
  }).shapes.syncPlugins.execute(new SyncPluginShapesCommand());
}

const noRun = (): never => {
  throw new Error("no workflow run is started or canceled here");
};

/** For a test that runs no workflow. */
export const noRunEngine: RunEnginePorts = {
  checkTaskCreation: { execute: noRun },
  resolveTaskWorkspace: { execute: noRun },
  checkAgentFolder: { execute: noRun },
  checkThreadQuiet: { execute: noRun },
  checkThreadEnded: { execute: noRun },
  checkApprovalGrant: { execute: noRun },
  getThreadContext: { execute: noRun },
  threads: { threadMessages: noRun },
  turns: { lastAnswer: noRun },
  askQuestions: { execute: noRun },
  findQuestion: { execute: noRun },
  withdrawQuestion: { execute: noRun },
  findQuietQuestion: { execute: noRun },
  withdrawTaskQuestion: { execute: noRun },
};

/** For a test whose features run no eval: waiting, stopping or messaging is a mistake. */
export const noTaskWork = {
  cancelTask: {
    execute: () => Promise.reject(new Error("no task is stopped here")),
  },
  waitForTask: {
    execute: () => Promise.reject(new Error("no task is waited for here")),
  },
  sendMessage: {
    execute: (): never => {
      throw new Error("no message is sent here");
    },
  },
};

export const chargeTaskApi = (store: Repositories) =>
  new ChargeTaskUseCase(store.tasks, new SqliteUnitOfWork(store));

/** `deps` with the task's and the approval's use cases, as a `FeatureDeps`. */
export const withTasks = <D extends Parameters<typeof taskApi>[0]>(
  deps: D,
): D &
  EntityDeps & {
    tasks: TaskModule & QuestionModule & CancellingModule;
    approvals: ApprovalUseCases;
    workflowViews: FeatureDeps["workflowViews"];
    subscriptions: SubscriptionModule;
    authenticateExternalCaller: FeatureDeps["authenticateExternalCaller"];
    features: FeatureUseCases;
  } => {
  const tasks = taskApi(deps);
  const entities = projectDeps(deps.project);
  const approvals = approvalApi(deps);
  return {
    ...entities,
    features: featureUseCases({
      ...entities,
      ...tasks,
      chargeTask: chargeTaskApi(deps.store),
      listPendingApprovals: approvals.listPending,
      grantApproval: approvals.grant,
      listRejectedApprovals: approvals.listRejected,
      runEngine: runEngineModule({
        tasks,
        agents: entities.agents,
        checkApprovalGrant: approvals.checkGrant,
        store: deps.store,
        gate: deps.gate,
        // No test here names a repo at a run's start.
        reach: { mayWorkIn: noRun },
      }),
      ...deps,
    }),
    ...deps,
    tasks,
    approvals,
    workflowViews: workflowModule({
      store: deps.store,
      agents: entities.agents,
    }),
    subscriptions: subscriptionsApi(
      deps.store,
      projectDeps(deps.project).agents.exists,
      deps.clock,
      tasks.createTask,
    ),
    authenticateExternalCaller: externalCallerApi(deps.store).authenticate,
  };
};

// The calls of an outside caller, as the goldens write them.
type Outside = { tasks: FeatureDeps["tasks"] };

export const createTask = (
  { tasks }: Outside,
  caller: Caller,
  req: { agent: string; input: string },
) =>
  tasks.createTask.execute(new CreateTaskCommand(caller, req.agent, req.input));

export const replyTask = (
  { tasks }: Outside,
  caller: Caller,
  taskId: string,
  message: string,
) => tasks.replyTask.execute(new ReplyTaskCommand(caller, taskId, message));

export const cancelTask = (
  { tasks }: Outside,
  caller: Caller,
  taskId: string,
) => tasks.cancelTask.execute(new CancelTaskCommand(caller, taskId));

/** Records each tool call on its task, as `main/stack.ts` subscribes it. */
export const recordToolCalls = (
  store: Repositories,
  events: EventPublisher & EventSubscriber,
) => {
  const { recordTaskToolCall } = taskPorts(store, events);
  return events.subscribe((e) => {
    if (e.type !== "tool_result") return;
    recordTaskToolCall.execute(
      new RecordTaskToolCallCommand(
        e.messageId,
        e.agent,
        e.call,
        e.decision,
        e.parent,
      ),
    );
  });
};

/** Applies task changes as a committing turn does, without a turn. */
export const applyChanges = (store: Repositories, changes: TaskChange[]) =>
  taskPorts(store).applyTaskChanges.execute(
    new ApplyTaskChangesCommand(changes),
  );

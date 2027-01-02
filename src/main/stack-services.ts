// What the stack builds next: the models, the Prolog engine, and the use cases
// that the HTTP server, the dispatcher and the background work share.

import { join } from "node:path";
import { GitWorkspaceGateway } from "../adapters/out/git/git-workspace.gateway.ts";
import { defaultWorktreesDir } from "../adapters/out/git/worktrees-dir.ts";
import { RegistryToolOfferReader } from "../adapters/out/registry/registry-tool-offer.reader.ts";
import { PrologEngine } from "../adapters/out/swipl/engine.ts";
import { FindAgentQuery } from "../core/agent/queries/find-agent/find-agent.query.ts";
import type { EntityDeps } from "../core/engine/entity-use-cases.ts";
import { TraceSettings } from "../core/gate/domain/model/trace-settings.ts";
import type { ReachReader } from "../core/gate/ports/out/reach.reader.ts";
import { workflowBlocks } from "../features/workflows/adapters/in/turn/prompt-block.ts";
import { offersWorkflowTool } from "../features/workflows/domain/model/tool-audience.ts";
import { approvalModule } from "./approval.module.ts";
import { prologDeps } from "./deps.ts";
import { cancellingModule } from "./engine.module.ts";
import { featureUseCases } from "./features.ts";
import { gateModule } from "./gate.module.ts";
import { threadReadsModule } from "./message.module.ts";
import { defaultModelsFile, modelCatalogOf } from "./model.module.ts";
import { questionModule } from "./question.module.ts";
import { runEngineModule } from "./run-engine.module.ts";
import type { StackOptions } from "./stack.ts";
import type { StackCore } from "./stack-core.ts";
import { subscriptionModule } from "./subscription.module.ts";
import { taskModule } from "./task.module.ts";
import { decideToolUseModule, toolCallModule } from "./tool-call.module.ts";
import { workflowModule } from "./workflow.module.ts";
import { keptAfterTimeoutModule } from "./worktree.module.ts";

export type StackServices = Awaited<ReturnType<typeof stackServices>>;

/**
 * Who is offered the `workflow` tool: those it is for, of those the option
 * names (everybody without it).
 */
export function workflowAudience(
  named: readonly string[] = ["*"],
  agents: Pick<EntityDeps["agents"], "find">,
  reach: Pick<ReachReader, "handsTasks">,
): (tool: string, agent: string) => boolean {
  return (tool, agent) => {
    if (tool !== "workflow") return false;
    if (!named.includes("*") && !named.includes(agent)) return false;
    const spec = agents.find.execute(new FindAgentQuery(agent));
    return (
      spec !== null && offersWorkflowTool(spec, () => reach.handsTasks(agent))
    );
  };
}

/** Who is offered the `channel` tool: those the option names, nobody without it. */
export function channelAudience(
  named: readonly string[] = [],
): (tool: string, agent: string) => boolean {
  return (tool, agent) =>
    tool === "channel" && (named.includes("*") || named.includes(agent));
}

export async function stackServices(core: StackCore, opts: StackOptions) {
  const { store, agentsDir } = opts;
  const {
    clock,
    ids,
    events,
    reads,
    message,
    externalCallers,
    lifecycle,
    listLoadableRoots,
    pluginRoots,
    entities,
    cancels,
  } = core;
  const workspace = new GitWorkspaceGateway();
  let { catalog, models } = opts;
  if (!models) {
    const file =
      opts.modelsConfig ??
      defaultModelsFile(entities.projectRoot.definitionsDir);
    catalog ??= modelCatalogOf(file, clock, opts.env);
    models = catalog;
  }
  const rulesDir =
    opts.rulesDir ?? join(entities.projectRoot.definitionsDir, "rules");
  const { gate, reachReader, explainedPolicy, ruleReader } = prologDeps({
    engine: await PrologEngine.start(),
    rulesDir,
    agentsDir,
    plugins: pluginRoots,
    granted: (agent, key) => store.approvals.grantFor(agent, key) !== null,
    // Read on each decision, so a changed setting applies to the next one (ADR 0153).
    traceMode: (agent) =>
      TraceSettings.modeFor(store.traceSettings.get(), agent),
  });
  const tasks = {
    ...taskModule({
      lifecycle,
      store,
      ...gateModule({ gate, store }),
      listAgents: entities.agents.list,
      resolveTaskTarget: entities.agents.resolveTaskTarget,
      findAgent: entities.agents.find,
      projectRoot: entities.projectRoot,
      workspace,
      clock,
      ids,
      events,
    }),
    ...questionModule({
      store,
      reads,
      events,
      clock,
      message,
      externalCallers,
    }),
    ...cancellingModule({ ...lifecycle, store, cancels, events }),
  };
  const approvals = approvalModule({
    store,
    reads,
    events,
    clock,
    ids,
    message,
    externalCallers,
  });
  const toolUse = decideToolUseModule({
    store,
    gate,
    approvals,
    tasks,
    events,
  });
  const subscriptions = subscriptionModule({
    findTaskChain: tasks.findTaskChain,
    store,
    clock,
    checkAgentExists: entities.agents.exists,
    createTask: tasks.createTask,
    getLatestCursor: tasks.getLatestCursor,
    listTasks: tasks.listTasks,
    listPendingApprovals: approvals.listPending,
    listPendingQuestions: tasks.listPendingQuestions,
    checkAnswerTrust: tasks.checkAnswerTrust,
  });
  const worktreesDir =
    opts.claude?.worktreesDir ?? defaultWorktreesDir(agentsDir);
  const audience = workflowAudience(
    opts.workflowTool,
    entities.agents,
    reachReader,
  );
  const features = featureUseCases({
    offersWorkflowTool: (agent) => audience("workflow", agent),
    store,
    ...entities,
    pluginRoots,
    clock,
    ids,
    events,
    findTaskChain: tasks.findTaskChain,
    findThreadTask: tasks.findThreadTask,
    listRecentTasks: tasks.listRecentTasks,
    listSubtasks: tasks.listSubtasks,
    listTaskEventsOfType: tasks.listTaskEventsOfType,
    recordTaskEvent: tasks.recordTaskEvent,
    listTasks: tasks.listTasks,
    applyTaskChanges: lifecycle.applyTaskChanges,
    announceEndedThreads: lifecycle.announceEndedThreads,
    getTask: tasks.getTask,
    createTask: tasks.createTask,
    chargeTask: tasks.chargeTask,
    listLatestTaskEvents: tasks.listLatestTaskEvents,
    listPendingApprovals: approvals.listPending,
    grantApproval: approvals.grant,
    listRejectedApprovals: approvals.listRejected,
    reactionReader: opts.reactionReader,
    noteReviewer: opts.noteReviewer,
    ...(opts.memoryDir !== undefined && { memoryRoot: opts.memoryDir }),
    ...(opts.pluginsFile !== undefined && { pluginsFile: opts.pluginsFile }),
    ...(listLoadableRoots && { listLoadableRoots }),
    cancelTask: tasks.cancelTask,
    waitForTask: tasks.waitForTask,
    sendMessage: lifecycle.sendMessage,
    findMessage: message.findMessage,
    gate,
    worktreesDir,
    parallel: opts.parallel,
    runEngine: runEngineModule({
      tasks,
      agents: entities.agents,
      checkApprovalGrant: approvals.checkGrant,
      store,
      gate,
      reach: reachReader,
    }),
    runApprovalLimitUsd: opts.runApprovalLimitUsd,
  });
  const channelOffered = channelAudience(opts.channelTool);
  const toolOffers = new RegistryToolOfferReader(
    store,
    (tool, agent) => audience(tool, agent) || channelOffered(tool, agent),
    features,
  );
  const turnBlocks = workflowBlocks({
    features,
    tasks,
    repositories: store,
    offers: toolOffers,
  });
  // One for the runners' turns and the server's `/mcp`.
  const toolCalls = toolCallModule({
    features,
    tasks,
    gate,
    auditLog: store,
    approvals,
    ...entities,
    ids,
    clock,
    events,
    toolOffers,
  });
  const workflowViews = workflowModule({ store, agents: entities.agents });
  const threadReads = threadReadsModule(store);
  const kept = keptAfterTimeoutModule(tasks);
  return {
    catalog,
    models,
    rulesDir,
    gate,
    reachReader,
    explainedPolicy,
    ruleReader,
    tasks,
    approvals,
    toolUse,
    toolCalls,
    subscriptions,
    worktreesDir,
    features,
    workflowViews,
    threadReads,
    kept,
    turnBlocks,
  };
}

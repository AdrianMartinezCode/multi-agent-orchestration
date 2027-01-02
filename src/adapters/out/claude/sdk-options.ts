// The query() options of one Agent SDK turn (ADR 0068).

import type { HookCallback, Options } from "@anthropic-ai/claude-agent-sdk";
import type { AgentSpec } from "../../../core/agent/domain/model/agent-spec.ts";
import { qualifiedSkill } from "../../../core/agent/domain/model/skill.ts";
import type { OpenTurn } from "../../../core/engine/open-turn.ts";
import { isToolless } from "../../../features/context.ts";
import { claudeCapabilityServers } from "../capabilities/registry.ts";
import { claudeDeny } from "./args.ts";
import { claudeSkillPlugins } from "./skill-plugins.ts";

/** query() options for one turn: the CLI runner's flags, as SDK options. */
export function sdkOptions(opts: {
  spec: AgentSpec;
  system: string;
  session: string | null;
  port: number;
  turn: OpenTurn;
  hook: HookCallback;
  abortController: AbortController;
  env: NodeJS.ProcessEnv;
  bin?: string;
  maxBudgetUsd?: number;
}): Options {
  const { spec, turn } = opts;
  // A toolless agent (the eval judge, ADR 0185) gets a plain system prompt, no
  // built-in tools and no MCP servers, so each turn stays small.
  const toolless = isToolless(spec);
  return {
    cwd: turn.workdir,
    abortController: opts.abortController,
    // A resumed session keeps the prompt it started with (ADR 0029).
    ...(opts.session
      ? { resume: opts.session }
      : {
          systemPrompt: toolless
            ? opts.system
            : {
                type: "preset",
                preset: "claude_code",
                append: opts.system,
              },
        }),
    ...(toolless && { tools: [] }),
    ...(spec.model && { model: spec.model }),
    ...(spec.effort && { effort: spec.effort }),
    ...(spec.fallbackModels && {
      fallbackModel: spec.fallbackModels.join(","),
    }),
    // Without it the stream carries a subagent's tool calls but not its text (ADR 0048).
    ...(spec.subagents && { forwardSubagentText: true }),
    // The agent's own subagents, run inside its run (ADR 0069).
    ...(spec.subagentDefs && {
      agents: subagentsOf(spec, spec.subagentDefs),
    }),
    // The agent's folder is a local plugin for its skills (ADR 0078), and
    // `shared/` a second one for shared skills (ADR 0127); only their
    // descriptions are in context until Claude uses one.
    ...(spec.skills && {
      plugins: claudeSkillPlugins(spec).map((path) => ({
        type: "local" as const,
        path,
        skipMcpDiscovery: true,
      })),
      skills: spec.skills.map((s) => qualifiedSkill(spec.id, s.name)),
    }),
    settingSources: [],
    // Auto memory off, as in the CLI's settings (ADR 0149).
    settings: {
      autoMemoryEnabled: false,
      // A skill's text must not run a command before the gate sees a tool call.
      disableSkillShellExecution: true,
      permissions: { deny: claudeDeny(spec) },
    },
    // Off the command line, and confirmed before the first prompt is sent. A
    // custom binary may be older than 2.1.327 or a stand-in (ADR 0178).
    settingsDelivery: opts.bin ? "argv" : "initialize",
    mcpServers: toolless
      ? {}
      : {
          // The agent's capabilities, one stdio server each (ADR 0100).
          ...claudeCapabilityServers(spec),
          agentbus: {
            type: "http",
            url: `http://127.0.0.1:${opts.port}/mcp`,
            headers: { Authorization: `Bearer ${turn.token}` },
          },
        },
    strictMcpConfig: true,
    permissionMode: "dontAsk",
    // Fail closed: a hook that throws blocks the tool call (ADR 0021).
    hooks: { PreToolUse: [{ hooks: [opts.hook], onFailure: "block" }] },
    env: opts.env,
    ...(opts.bin && { pathToClaudeCodeExecutable: opts.bin }),
    ...(opts.maxBudgetUsd !== undefined && {
      maxBudgetUsd: opts.maxBudgetUsd,
    }),
  };
}

function subagentsOf(
  spec: AgentSpec,
  defs: NonNullable<AgentSpec["subagentDefs"]>,
): NonNullable<Options["agents"]> {
  return Object.fromEntries(
    defs.map((d) => [
      d.name,
      {
        description: d.description,
        prompt: d.prompt,
        // Foreground, so the lead waits for its findings (ADR 0080).
        background: false,
        ...(d.tools && { tools: d.tools }),
        ...(d.model && { model: d.model }),
        ...(d.maxTurns && { maxTurns: d.maxTurns }),
        ...(d.effort && { effort: d.effort }),
        ...(d.skills && {
          skills: d.skills.map((s) => qualifiedSkill(spec.id, s)),
        }),
      },
    ]),
  );
}

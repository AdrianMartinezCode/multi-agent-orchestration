// A scripted stand-in for the Agent SDK's query() that plays the researcher
// (ADR 0069) without a model: it asks the gate, as the SDK would, to start
// two `research-worker` subagents and a `citation-checker`, reports them
// through the stream, writes `runs/<task id>/report.md` in its worktree and
// answers with the path. Used by the acceptance test and `pnpm sandbox:tasks`.
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import type {
  HookCallback,
  Options,
  SDKMessage,
} from "@anthropic-ai/claude-agent-sdk";
import type { QueryFn } from "../src/adapters/claude/sdk-runner.ts";

const WORKERS = [
  ["research-worker", "Sources and evidence for the first part"],
  ["research-worker", "Sources and evidence for the second part"],
  ["citation-checker", "Cite the report"],
] as const;

const msg = (m: Record<string, unknown>) => m as unknown as SDKMessage;

/** Asks the in-process gate about a tool call; true when allowed. */
async function allowed(
  hook: HookCallback,
  tool: string,
  input: Record<string, unknown>,
  id: string,
  agentId?: string,
): Promise<boolean> {
  const out = (await hook(
    {
      hook_event_name: "PreToolUse",
      tool_name: tool,
      tool_input: input,
      tool_use_id: id,
      session_id: "fake",
      transcript_path: "",
      cwd: "",
      ...(agentId && { agent_id: agentId }),
    },
    id,
    { signal: new AbortController().signal },
  )) as { hookSpecificOutput?: { permissionDecision?: string } };
  return out.hookSpecificOutput?.permissionDecision !== "deny";
}

/** query() for the researcher; `stepMs` paces it so the page can show it live. */
export function fakeResearcher(opts: { stepMs?: number } = {}): QueryFn {
  const step = () => sleep(opts.stepMs ?? 0);
  let runs = 0;
  return ((params: { prompt: string; options: Options }) => {
    const { prompt, options } = params;
    const found = options.hooks?.PreToolUse?.[0]?.hooks[0];
    if (!found) throw new Error("no PreToolUse hook");
    const hook: HookCallback = found;
    const run = ++runs;
    const session = `fake-session-${run}`;
    async function* script(): AsyncGenerator<SDKMessage> {
      const taskId = prompt.match(/\bTask (t_[0-9a-f]+)/)?.[1] ?? `run-${run}`;
      const question = prompt.split("\n\n").slice(1).join(" ").trim();
      yield msg({
        type: "system",
        subtype: "init",
        session_id: session,
        mcp_servers: [{ name: "agentbus", status: "connected" }],
      });
      yield msg({
        type: "assistant",
        parent_tool_use_id: null,
        session_id: session,
        message: {
          id: `m-${run}-plan`,
          model: "claude-opus-5-5",
          content: [
            { type: "text", text: "Two parts; one worker each, then cite." },
          ],
          usage: { input_tokens: 1200, output_tokens: 80 },
        },
      });
      const started: string[] = [];
      for (const [i, [type, description]] of WORKERS.entries()) {
        // Workers run in parallel; the checker runs after them.
        if (type === "citation-checker") {
          for (const [j, id] of started.entries()) {
            await step();
            yield msg({
              type: "system",
              subtype: "task_notification",
              task_id: `sub-${run}-${j}`,
              tool_use_id: id,
              status: "completed",
              summary: `Findings ${j + 1} written: 4 sources.`,
            });
          }
        }
        const id = `toolu_${run}_${i}`;
        const input = { subagent_type: type, description, prompt: question };
        if (!(await allowed(hook, "Agent", input, id))) {
          yield msg({
            type: "result",
            subtype: "error_during_execution",
            is_error: true,
            errors: [`the gate denied subagent ${type}`],
            session_id: session,
          });
          return;
        }
        await step();
        yield msg({
          type: "system",
          subtype: "task_started",
          task_id: `sub-${run}-${i}`,
          tool_use_id: id,
          subagent_type: type,
          description,
        });
        const tool = type === "citation-checker" ? "WebFetch" : "WebSearch";
        await allowed(
          hook,
          tool,
          { query: question },
          `${id}_t`,
          `sub-${run}-${i}`,
        );
        if (type === "research-worker") started.push(id);
      }
      await step();
      yield msg({
        type: "system",
        subtype: "task_notification",
        task_id: `sub-${run}-2`,
        tool_use_id: `toolu_${run}_2`,
        status: "completed",
        summary: "Added 8 citations.",
      });
      const dir = join(options.cwd ?? ".", "runs", taskId);
      mkdirSync(dir, { recursive: true });
      writeFileSync(
        join(dir, "report.md"),
        `# ${question}\n\nA scripted report (no model was called).\n`,
      );
      const path = `runs/${taskId}/report.md`;
      yield msg({
        type: "result",
        subtype: "success",
        is_error: false,
        result: `Report: \`${path}\`. Two workers, eight citations (scripted).`,
        session_id: session,
        total_cost_usd: 0.42,
        duration_ms: 3 * (opts.stepMs ?? 0),
        modelUsage: {},
      });
    }
    return script();
  }) as unknown as QueryFn;
}

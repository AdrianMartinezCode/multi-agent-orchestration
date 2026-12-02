#!/usr/bin/env node
// A stand-in for `claude -p` in runner tests. It reads the same flags, calls the
// PreToolUse hook URL and the agentbus MCP URL with the turn token the way the
// real CLI does, and prints stream-json lines. FAKE_CLAUDE (JSON) scripts it:
//   { steps: [{ gate: { tool, input } } | { mcp: { tool, args } } | { sleep: ms } | { raw: "line" }
//             | { subagent: { type, prompt, late, steps: [{ text } | { gate: { tool, input } }] } }],
// A subagent step calls the hook for the Agent tool and, when allowed, prints
// task_started (after its steps with `late`) and its lines with parent_tool_use_id,
// calling the hook for its tools with agent_id and agent_type, as the real CLI does.
//     result: "success" | "error" | "none", text, exitCode, agentbus, record: "<file>" }
import { randomUUID } from "node:crypto";
import { appendFileSync, readFileSync, writeFileSync } from "node:fs";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";

const script = JSON.parse(process.env.FAKE_CLAUDE ?? "{}");
const argv = process.argv.slice(2);
const flag = (name) => {
  const i = argv.indexOf(name);
  return i === -1 ? undefined : argv[i + 1];
};
// Main replies carry usage and the model, like the real CLI (ADR 0053).
const USAGE = {
  input_tokens: 10,
  cache_read_input_tokens: 1000,
  cache_creation_input_tokens: 190,
  output_tokens: 20,
};
const out = (obj) => {
  if (obj.type === "assistant" && obj.message && !obj.parent_tool_use_id) {
    obj.message.model = "claude-fake";
    obj.message.usage = USAGE;
  }
  process.stdout.write(`${JSON.stringify(obj)}\n`);
};
const prompt = readFileSync(0, "utf8");
const token = process.env.AGENT_TURN_TOKEN ?? "";
const expand = (headers) =>
  Object.fromEntries(
    Object.entries(headers).map(([k, v]) => [
      k,
      // biome-ignore lint/suspicious/noTemplateCurlyInString: Claude Code's env-var syntax, expanded here like the real CLI does
      v.replace("${AGENT_TURN_TOKEN}", token),
    ]),
  );

const resume = flag("--resume");
const record = (entry) =>
  script.record && appendFileSync(script.record, `${JSON.stringify(entry)}\n`);
record({
  argv,
  prompt,
  cwd: process.cwd(),
  token,
  env: Object.keys(process.env),
});

if (resume === "missing-session") {
  console.error(`No conversation found with session ID: ${resume}`);
  out({
    type: "result",
    subtype: "error_during_execution",
    is_error: true,
    session_id: resume,
    errors: [`No conversation found with session ID: ${resume}`],
  });
  process.exit(1);
}

const sessionId = resume ?? randomUUID();
const hook = JSON.parse(flag("--settings")).hooks.PreToolUse[0].hooks[0];
const bus = JSON.parse(flag("--mcp-config")).mcpServers.agentbus;
out({
  type: "system",
  subtype: "init",
  session_id: sessionId,
  cwd: process.cwd(),
  permissionMode: flag("--permission-mode"),
  mcp_servers: [{ name: "agentbus", status: script.agentbus ?? "connected" }],
});

const gate = async (tool, input, toolUseId, extra = {}) => {
  const res = await fetch(hook.url, {
    method: "POST",
    headers: { ...expand(hook.headers), "content-type": "application/json" },
    body: JSON.stringify({
      session_id: sessionId,
      hook_event_name: "PreToolUse",
      tool_name: tool,
      tool_input: input,
      tool_use_id: toolUseId,
      ...extra,
    }),
  });
  const reply = await res.json();
  record({ gate: tool, status: res.status, reply, ...extra });
  return reply?.hookSpecificOutput?.permissionDecision === "allow";
};

let client;
let n = 0;
for (const step of script.steps ?? []) {
  const id = `msg_${++n}`;
  if (step.sleep) await new Promise((r) => setTimeout(r, step.sleep));
  if (step.raw) process.stdout.write(`${step.raw}\n`);
  if (step.subagent) {
    const sub = step.subagent;
    const parent = `toolu_${n}`;
    const input = { subagent_type: sub.type, prompt: sub.prompt };
    out({
      type: "assistant",
      parent_tool_use_id: null,
      message: {
        id,
        content: [{ type: "tool_use", id: parent, name: "Agent", input }],
      },
    });
    if (await gate("Agent", input, parent)) {
      const taskId = `task_${n}`;
      const started = {
        type: "system",
        subtype: "task_started",
        task_id: taskId,
        tool_use_id: parent,
        subagent_type: sub.type,
      };
      if (!sub.late) out(started);
      let k = 0;
      for (const inner of sub.steps ?? []) {
        const innerId = `${id}_sub_${++k}`;
        const content = inner.text
          ? [{ type: "text", text: inner.text }]
          : [
              {
                type: "tool_use",
                id: `toolu_${innerId}`,
                name: inner.gate.tool,
                input: inner.gate.input,
              },
            ];
        out({
          type: "assistant",
          parent_tool_use_id: parent,
          message: { id: innerId, content },
        });
        if (inner.gate) {
          await gate(inner.gate.tool, inner.gate.input, `toolu_${innerId}`, {
            agent_id: taskId,
            agent_type: sub.type,
          });
        }
      }
      if (sub.late) out(started);
      out({
        type: "system",
        subtype: "task_notification",
        task_id: taskId,
        tool_use_id: parent,
        status: "completed",
      });
    }
  }
  if (step.gate) {
    out({
      type: "assistant",
      parent_tool_use_id: null,
      message: {
        id,
        content: [
          {
            type: "tool_use",
            id: `toolu_${n}`,
            name: step.gate.tool,
            input: step.gate.input,
          },
        ],
      },
    });
    await gate(step.gate.tool, step.gate.input, `toolu_${n}`);
  }
  if (step.mcp) {
    out({
      type: "assistant",
      parent_tool_use_id: null,
      message: {
        id,
        content: [
          {
            type: "tool_use",
            id: `toolu_${n}`,
            name: `mcp__agentbus__${step.mcp.tool}`,
            input: step.mcp.args,
          },
        ],
      },
    });
    if (!client) {
      client = new Client({ name: "fake-claude", version: "0" });
      await client.connect(
        new StreamableHTTPClientTransport(new URL(bus.url), {
          requestInit: { headers: expand(bus.headers) },
        }),
      );
    }
    const result = await client.callTool({
      name: step.mcp.tool,
      arguments: step.mcp.args,
    });
    record({ mcp: step.mcp.tool, text: result.content[0]?.text });
  }
}
await client?.close();

if (script.result !== "none") {
  const ok = (script.result ?? "success") === "success";
  out({
    type: "assistant",
    parent_tool_use_id: null,
    message: {
      id: `msg_${++n}`,
      content: [{ type: "text", text: script.text ?? "Done." }],
    },
  });
  out(
    ok
      ? {
          type: "result",
          subtype: "success",
          is_error: false,
          result: script.text ?? "Done.",
          session_id: sessionId,
          total_cost_usd: 0.01,
          duration_ms: 1234,
          modelUsage: {
            "claude-fake": {
              inputTokens: 30,
              outputTokens: 50,
              cacheReadInputTokens: 2000,
              cacheCreationInputTokens: 400,
              contextWindow: 200000,
            },
          },
        }
      : {
          type: "result",
          subtype: "error_during_execution",
          is_error: true,
          session_id: sessionId,
          errors: ["something broke"],
        },
  );
}
if (script.write) writeFileSync(script.write.path, script.write.content);
process.exit(script.exitCode ?? 0);

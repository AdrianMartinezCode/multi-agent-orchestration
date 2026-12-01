#!/usr/bin/env node
// A stand-in for `claude -p` in runner tests. It reads the same flags, calls the
// PreToolUse hook URL and the agentbus MCP URL with the turn token the way the
// real CLI does, and prints stream-json lines. FAKE_CLAUDE (JSON) scripts it:
//   { steps: [{ gate: { tool, input } } | { mcp: { tool, args } } | { sleep: ms } | { raw: "line" }],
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
const out = (obj) => process.stdout.write(`${JSON.stringify(obj)}\n`);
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

let client;
let n = 0;
for (const step of script.steps ?? []) {
  const id = `msg_${++n}`;
  if (step.sleep) await new Promise((r) => setTimeout(r, step.sleep));
  if (step.raw) process.stdout.write(`${step.raw}\n`);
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
    const res = await fetch(hook.url, {
      method: "POST",
      headers: { ...expand(hook.headers), "content-type": "application/json" },
      body: JSON.stringify({
        session_id: sessionId,
        hook_event_name: "PreToolUse",
        tool_name: step.gate.tool,
        tool_input: step.gate.input,
        tool_use_id: `toolu_${n}`,
      }),
    });
    record({
      gate: step.gate.tool,
      status: res.status,
      reply: await res.json(),
    });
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

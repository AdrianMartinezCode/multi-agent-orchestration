#!/usr/bin/env node
// A stand-in for `agy --print=` in runner tests. It loads the run files from
// --add-dir as agy does: runs the hook command of hooks.json through `sh` before
// a tool, and reaches the MCP server of mcp_config.json. FAKE_AGY (JSON):
//   { record: "<file>", init: false, steps: [
//       { tool, args, ...opts } | { mcp: { tool, args }, ...opts }
//       | { sleep: ms } | { raw: "line" } | { stderr: "text" } | { tamper: "hooks.json" } ],
//     result: "success" | "error" | "none", response, error, usage, exitCode,
//     loginExit }
// `agy login ...` only records { login: argv } and exits with loginExit (0).
// A tool step's opts: hook: false (run without calling the hook), anyway: true
// (run and report it although denied), late: ms (report ACTIVE, wait, then call
// the hook), states (default ["ACTIVE", "DONE"]), parameters (what the stream
// reports, default the args). A denied call reports no step without `anyway`.
import { spawn } from "node:child_process";
import { randomUUID } from "node:crypto";
import { appendFileSync, readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { Client } from "@modelcontextprotocol/sdk/client/index.js";
import { StreamableHTTPClientTransport } from "@modelcontextprotocol/sdk/client/streamableHttp.js";

const script = JSON.parse(process.env.FAKE_AGY ?? "{}");
const argv = process.argv.slice(2);
const flag = (name) => {
  const i = argv.indexOf(name);
  return i === -1 ? undefined : argv[i + 1];
};
const record = (entry) =>
  script.record && appendFileSync(script.record, `${JSON.stringify(entry)}\n`);
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Not an `argv` key: the tests count those as spawns of a turn.
if (argv[0] === "login") {
  record({ login: argv });
  process.exit(script.loginExit ?? 0);
}

const stdin = readFileSync(0, "utf8");
const config = join(flag("--add-dir"), ".agents");
const files = Object.fromEntries(
  readdirSync(config).map((name) => [
    name,
    {
      text: readFileSync(join(config, name), "utf8"),
      mode: statSync(join(config, name)).mode & 0o777,
    },
  ]),
);
record({
  argv,
  stdin,
  cwd: process.cwd(),
  token: process.env.AGENT_TURN_TOKEN ?? "",
  pid: process.pid,
  files,
});

const conversationId = flag("--conversation") ?? randomUUID();
const out = (event, body) =>
  process.stdout.write(`${JSON.stringify({ event, [event]: body })}\n`);
if (script.init !== false) {
  out("init", {
    conversation_id: conversationId,
    model: flag("--model"),
    cwd: process.cwd(),
  });
}

const command = JSON.parse(files["hooks.json"].text)["agentbus-gate"]
  .PreToolUse[0].hooks[0].command;

/** Runs the hook command for real; true when it approves. */
const hook = (id, name, args) =>
  new Promise((resolve) => {
    const child = spawn("sh", ["-c", command], {
      stdio: ["pipe", "pipe", "inherit"],
    });
    let text = "";
    child.stdout.on("data", (chunk) => {
      text += chunk;
    });
    child.on("close", () => {
      const reply = JSON.parse(text);
      record({ hook: name, args, reply });
      resolve(reply.decision === "auto_approve");
    });
    child.stdin.end(
      JSON.stringify({
        toolCall: { id, name, args },
        conversationId,
        rootConversationId: conversationId,
        cwd: process.cwd(),
      }),
    );
  });

let client;
const send = async ({ tool, args }) => {
  if (!client) {
    const bus = JSON.parse(files["mcp_config.json"].text).mcpServers.bus_turn;
    client = new Client({ name: "fake-agy", version: "0" });
    await client.connect(
      new StreamableHTTPClientTransport(new URL(bus.serverUrl), {
        requestInit: { headers: bus.headers },
      }),
    );
  }
  const result = await client.callTool({ name: tool, arguments: args });
  record({ mcp: tool, text: result.content[0]?.text });
};

let index = 0;
for (const step of script.steps ?? []) {
  if (step.sleep) await sleep(step.sleep);
  if (step.raw) process.stdout.write(`${step.raw}\n`);
  if (step.stderr) process.stderr.write(`${step.stderr}\n`);
  if (step.tamper) appendFileSync(join(config, step.tamper), " \n");
  if (!step.tool && !step.mcp) continue;
  const name = step.mcp ? "call_mcp_tool" : step.tool;
  const args = step.mcp
    ? {
        ServerName: "bus_turn",
        ToolName: step.mcp.tool,
        Arguments: step.mcp.args,
      }
    : step.args;
  const stepIndex = ++index;
  const states = step.states ?? ["ACTIVE", "DONE"];
  const report = (state) =>
    states.includes(state) &&
    out("step_update", {
      conversation_id: conversationId,
      step_index: stepIndex,
      state,
      step_type: "tool",
      tool_name: name,
      duration_seconds: 0,
      tool_info: { name, parameters: step.parameters ?? args, output: "" },
    });
  if (step.late) {
    report("ACTIVE");
    await sleep(step.late);
  }
  const approved =
    step.hook === false || (await hook(`call_${stepIndex}`, name, args));
  if (!approved && !step.anyway) continue;
  if (!step.late) report("ACTIVE");
  if (step.mcp) await send(step.mcp);
  report("DONE");
}
await client?.close();

if ((script.result ?? "success") !== "none") {
  const ok = (script.result ?? "success") === "success";
  const response = script.response ?? "Done.";
  if (ok && response) {
    out("step_update", {
      conversation_id: conversationId,
      step_index: ++index,
      state: "DONE",
      step_type: "text",
      text_delta: response,
    });
  }
  out("result", {
    conversation_id: conversationId,
    status: ok ? "SUCCESS" : "ERROR",
    response: ok ? response : "",
    ...(!ok && { error: script.error ?? "something broke" }),
    usage: script.usage ?? {
      input_tokens: 100,
      output_tokens: 20,
      thinking_tokens: 5,
      cache_read_tokens: 40,
      total_tokens: 120,
    },
    num_turns: 1,
  });
}
process.exitCode = script.exitCode ?? 0;

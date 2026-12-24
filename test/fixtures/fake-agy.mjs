#!/usr/bin/env node
// A stand-in for `agy --print=` in runner tests. It loads the run files from
// --add-dir as agy does: runs the hook command of hooks.json through `sh` before
// a tool, and reaches the MCP server of mcp_config.json. FAKE_AGY (JSON):
//   { record: "<file>", init: false, unknown: true, usage: false, steps: [
//       { tool, args, ...opts } | { mcp: { tool, args }, ...opts }
//       | { reply: { text, usage } } | { sleep: ms } | { raw: "line" }
//       | { stderr: "text" } | { tamper: "hooks.json" } ],
//     result: "success" | "error" | "none", response, error, exitCode,
//     loginExit }
// `agy login ...` only records { login: argv } and exits with loginExit (0).
// `unknown` answers --conversation as for a conversation agy does not have.
// A `reply` is an agent_response step, as is the final response; `usage: false`
// leaves the usage off all of them. result.usage is the conversation's total.
// A tool step's opts: hook: false (run without calling the hook), anyway: true
// (run and report it although denied), fail: true (end in ERROR), late: ms
// (report ACTIVE, wait, then call the hook), pause: ms (wait before the end),
// index (step_index, to interleave calls), states (which of ACTIVE, DONE and
// ERROR to report, default all), parameters (what the stream reports, default
// the args). A denied call without `anyway` reports ACTIVE, then ERROR.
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
/** The running total of the conversation, which already had earlier turns. */
const total = {
  input_tokens: 18025,
  output_tokens: 900,
  thinking_tokens: 100,
  cache_read_tokens: 5000,
  total_tokens: 18925,
};

if (script.unknown && flag("--conversation")) {
  out("result", {
    conversation_id: conversationId,
    status: "ERROR",
    response: "",
    error: `conversation "${conversationId}" not found`,
    num_turns: 0,
    usage: Object.fromEntries(Object.keys(total).map((k) => [k, 0])),
  });
  process.exit(1);
}

// Unlike the other events, init has conversation_id beside its body.
if (script.init !== false) {
  process.stdout.write(
    `${JSON.stringify({
      event: "init",
      conversation_id: conversationId,
      init: {
        model: flag("--model"),
        cwd: process.cwd(),
        tools: ["run_command"],
        permission_mode: "default",
      },
    })}\n`,
  );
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
const USAGE = {
  input_tokens: 100,
  output_tokens: 20,
  thinking_tokens: 5,
  cache_read_tokens: 40,
  total_tokens: 120,
};
/** One model call: its text, if it said any, and its own usage. */
const reply = (text, usage = USAGE) => {
  const counted = script.usage !== false;
  if (counted) for (const k in total) total[k] += usage[k] ?? 0;
  out("step_update", {
    conversation_id: conversationId,
    step_index: ++index,
    state: "DONE",
    step_type: "agent_response",
    duration_seconds: 1.7,
    ...(text && { text_delta: text }),
    ...(counted && { usage }),
  });
};

for (const step of script.steps ?? []) {
  if (step.sleep) await sleep(step.sleep);
  if (step.raw) process.stdout.write(`${step.raw}\n`);
  if (step.stderr) process.stderr.write(`${step.stderr}\n`);
  if (step.tamper) appendFileSync(join(config, step.tamper), " \n");
  if (step.reply) reply(step.reply.text, step.reply.usage);
  if (!step.tool && !step.mcp) continue;
  const name = step.mcp ? "call_mcp_tool" : step.tool;
  const args = step.mcp
    ? {
        ServerName: "bus_turn",
        ToolName: step.mcp.tool,
        Arguments: step.mcp.args,
      }
    : step.args;
  const stepIndex = step.index ?? ++index;
  const states = step.states ?? ["ACTIVE", "DONE", "ERROR"];
  const report = (state, message) =>
    states.includes(state) &&
    out("step_update", {
      conversation_id: conversationId,
      step_index: stepIndex,
      state,
      step_type: "tool",
      tool_name: name,
      duration_seconds: 0,
      tool_info: {
        name,
        parameters: step.parameters ?? args,
        output: "",
        ...(message && { error: { type: "TOOL_ERROR", message } }),
      },
    });
  if (step.late) {
    report("ACTIVE");
    await sleep(step.late);
  }
  const approved =
    step.hook === false || (await hook(`call_${stepIndex}`, name, args));
  if (!step.late) report("ACTIVE");
  if (step.pause) await sleep(step.pause);
  if (!approved && !step.anyway) {
    report(
      "ERROR",
      "tool call denied by pre-tool hook: denied by bash_allowed",
    );
  } else if (step.fail) {
    report("ERROR", "exit status 1");
  } else {
    if (step.mcp) await send(step.mcp);
    report("DONE");
  }
}
await client?.close();

if ((script.result ?? "success") !== "none") {
  const ok = (script.result ?? "success") === "success";
  const response = script.response ?? "Done.";
  if (ok && response) reply(response);
  out("result", {
    conversation_id: conversationId,
    status: ok ? "SUCCESS" : "ERROR",
    response: ok ? response : "",
    ...(!ok && { error: script.error ?? "something broke" }),
    usage: total,
    num_turns: 1,
  });
}
process.exitCode = script.exitCode ?? 0;

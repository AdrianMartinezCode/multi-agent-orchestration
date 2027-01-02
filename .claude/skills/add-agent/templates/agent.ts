// agentbus/agents/<id>/agent.ts: the agent's own tools, hooks and runner (ADR 0082, 0084). Optional.
// Reloaded on the next turn after an edit; modules it imports are not.
// Each call is gated as custom_tool: only this agent may call its tools, and
// a risky one asks in a tainted thread. A tool runs at once, so a retried turn
// may run it again: keep tools read-only or safe to repeat.
import { defineAgent } from "../../../src/sdk/agent.ts";

export default defineAgent({
  tools: [
    {
      name: "<snake_case_name>",
      description: "<What it does and returns, for the model.>",
      parameters: {
        type: "object",
        properties: { id: { type: "string", description: "<…>" } },
        required: ["id"],
      },
      // risky: true,  // changes something outside: ask in tainted threads
      // A second argument gives { agent, thread, messageId, dir }.
      run: async (args) => {
        return `<text for the model about ${String(args.id)}>`;
      },
    },
  ],
  // Optional hooks (ADR 0084); delete the ones you do not need.
  // context: (turn) => "<text for this turn, e.g. what a status file says>",
  // afterTurn: (report, turn) => { /* report: { status, output?, error? } */ },
  // With `runner: code` in agent.md, run does the whole turn instead of a model:
  // run: async (turn) => {
  //   const reply = await turn.tool("send_message", { to: "<agent>", body: turn.body });
  //   return `<final text> (${reply})`;
  // },
});

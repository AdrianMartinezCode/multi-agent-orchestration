// Manual check against a real model: `pnpm smoke:model [alias]` (default alias: "default").
// Asks for one send_message tool call and prints the events. Needs .env for OpenRouter.
import { existsSync } from "node:fs";
import type { TurnRequest } from "../src/core/domain/types.ts";
import { createModel } from "../src/main/create-model.ts";
import { loadModelsConfig } from "../src/main/models-config.ts";

if (existsSync(".env")) process.loadEnvFile(".env");

const alias = process.argv[2] ?? "default";
const model = createModel(alias, loadModelsConfig());

const req: TurnRequest = {
  model: alias,
  messages: [
    {
      role: "system",
      content:
        "You are planner. Delegate writing to the agent 'writer' using the send_message tool.",
    },
    { role: "user", content: "Get a haiku about message queues written." },
  ],
  tools: [
    {
      name: "send_message",
      description: "Send a message to another agent.",
      parameters: {
        type: "object",
        properties: {
          to: { type: "string", description: "Receiving agent id" },
          body: { type: "string", description: "Message text (markdown)" },
        },
        required: ["to", "body"],
      },
    },
  ],
};

const started = Date.now();
let toolCalls = 0;
for await (const event of model.complete(req)) {
  if (event.type === "tool_call") toolCalls += 1;
  console.log(JSON.stringify(event));
}
console.log(
  `${alias}: ${toolCalls > 0 ? "OK, tool call received" : "NO tool call"} in ${Date.now() - started} ms`,
);
process.exitCode = toolCalls > 0 ? 0 : 1;

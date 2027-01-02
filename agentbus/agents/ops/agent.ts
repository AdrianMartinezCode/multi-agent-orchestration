// Ops applies merged changes to the running server (ADR 0091): it pulls main
// into the server's checkout and asks for a restart, which waits for every
// running turn, its own included, to end, and for a hold such as an eval run.
import { dirname } from "node:path";
import {
  pullUpdate,
  restart,
} from "../../../src/adapters/out/system/self-update.ts";
import { defineAgent } from "../../../src/sdk/agent.ts";

export default defineAgent({
  tools: [
    {
      name: "apply_update",
      description:
        "Pull origin main into the server's own checkout (fast-forward only), install and build what changed, then restart the server once every running turn, yours included, has ended and no eval run is in progress in the server. Use after a merge to main, never before.",
      parameters: { type: "object", properties: {} },
      risky: true,
      run(_args, ctx) {
        const root = dirname(dirname(ctx.dir));
        const result = pullUpdate(root);
        if (result.status === "up-to-date") {
          return `already up to date at ${result.head.slice(0, 7)}; no restart needed`;
        }
        restart.request(
          `update ${result.from.slice(0, 7)}..${result.to.slice(0, 7)} by ${ctx.agent}`,
        );
        const held = restart.heldBy;
        return [
          `pulled ${result.commits.length} commit(s) into ${root}:`,
          ...result.commits.map((c) => `- ${c}`),
          ...(result.steps.length
            ? [`then ran: ${result.steps.join(", ")}`]
            : []),
          held
            ? `The restart waits for this first: ${held}. After that the server restarts when running turns end: finish your report now and end your turn.`
            : "The server restarts when running turns end, yours included: finish your report now and end your turn.",
        ].join("\n");
      },
    },
  ],
});

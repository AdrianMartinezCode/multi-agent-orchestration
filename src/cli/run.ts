import { setTimeout as sleep } from "node:timers/promises";
import type { Dispatcher } from "../dispatcher.ts";
import type { CommandContext } from "./commands.ts";
import { formatOutcome } from "./format.ts";
import { type Stack, startStack } from "./stack.ts";

const POLL_MS = 1000;
export const DEFAULT_PORT = 7777;

/** Recovers unfinished claims, then starts the server and the dispatcher. */
function start(ctx: CommandContext, port: number): Promise<Stack> {
  const recovered = ctx.store.recover();
  if (recovered > 0) ctx.out(`recovered ${recovered} unfinished message(s)`);
  return startStack({
    store: ctx.store,
    agentsDir: ctx.agentsDir,
    port,
    onTurn: (o) => ctx.out(formatOutcome(o)),
  });
}

/** Runs turns forever, sleeping while the queue is empty. Ctrl-C stops the process. */
async function pollForever(dispatcher: Dispatcher): Promise<never> {
  for (;;) {
    if ((await dispatcher.runOnce()) !== "worked") await sleep(POLL_MS);
  }
}

/**
 * Runs turns: until idle with `once`, else polling forever (Ctrl-C to stop; an
 * interrupted turn is replayed on the next run). Claude Code turns need
 * `/gate` and `/mcp`, so the server runs here too, on a free port with no
 * page URL printed (ADR 0028).
 */
export async function run(
  ctx: CommandContext,
  opts: { once?: boolean } = {},
): Promise<void> {
  const stack = await start(ctx, 0);
  try {
    if (opts.once) {
      const { turns, stopped } = await stack.dispatcher.runUntilIdle();
      ctx.out(
        stopped === "paused"
          ? `paused after ${turns} turn(s): the rules do not load (see the error above)`
          : `idle after ${turns} turn(s)`,
      );
      return;
    }
    ctx.out("running; Ctrl-C to stop");
    await pollForever(stack.dispatcher);
  } finally {
    await stack.close();
  }
}

/**
 * The agent loop and the HTTP server in one process (the only writer, ADR 0018).
 * A new token every start; the printed URL is the way in.
 */
export async function serve(
  ctx: CommandContext,
  opts: { port: number },
): Promise<void> {
  const stack = await start(ctx, opts.port);
  ctx.out(`serving on http://127.0.0.1:${stack.port}/?token=${stack.token}`);
  ctx.out("open that URL in a browser; Ctrl-C to stop");
  await pollForever(stack.dispatcher);
}

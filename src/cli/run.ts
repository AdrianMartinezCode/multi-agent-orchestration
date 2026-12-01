import { setTimeout as sleep } from "node:timers/promises";
import { loadAgents } from "../agent.ts";
import { Dispatcher } from "../dispatcher.ts";
import { EventBus } from "../events.ts";
import { gate } from "../gate.ts";
import { NativeRunner } from "../loop.ts";
import { createModel, loadModelsConfig, type ModelAdapter } from "../model.ts";
import { createApp } from "../server/app.ts";
import { newToken } from "../server/auth.ts";
import { listenLocal } from "../server/start.ts";
import type { CommandContext } from "./commands.ts";
import { formatOutcome } from "./format.ts";

const POLL_MS = 1000;
export const DEFAULT_PORT = 7777;

/** Recovers unfinished claims and builds the dispatcher over every agent folder. */
function startRunner(ctx: CommandContext, events?: EventBus): Dispatcher {
  const recovered = ctx.store.recover();
  if (recovered > 0) ctx.out(`recovered ${recovered} unfinished message(s)`);

  const config = loadModelsConfig();
  const models = new Map<string, ModelAdapter>();
  const native = new NativeRunner({
    store: ctx.store,
    gate,
    models: (alias) => {
      let model = models.get(alias);
      if (!model) {
        model = createModel(alias, config);
        models.set(alias, model);
      }
      return model;
    },
    ...(events && { events }),
  });
  return new Dispatcher({
    store: ctx.store,
    agents: new Map(loadAgents(ctx.agentsDir).map((a) => [a.id, a])),
    runners: { provider: native },
    onTurn: (o) => ctx.out(formatOutcome(o)),
    ...(events && { events }),
  });
}

/** Runs turns forever, sleeping while the queue is empty. Ctrl-C stops the process. */
async function pollForever(runner: Dispatcher): Promise<never> {
  for (;;) {
    if ((await runner.runOnce()) === "idle") await sleep(POLL_MS);
  }
}

/**
 * Runs turns: until idle with `once`, else polling forever (Ctrl-C to stop; an
 * interrupted turn is replayed on the next run).
 */
export async function run(
  ctx: CommandContext,
  opts: { once?: boolean } = {},
): Promise<void> {
  const runner = startRunner(ctx);
  if (opts.once) {
    const { turns, stopped } = await runner.runUntilIdle();
    ctx.out(
      stopped === "idle"
        ? `idle after ${turns} turn(s)`
        : `stopped after ${turns} turns (max turns reached)`,
    );
    return;
  }
  ctx.out("running; Ctrl-C to stop");
  await pollForever(runner);
}

/**
 * The agent loop and the HTTP server in one process (the only writer, ADR 0018).
 * A new token every start; the printed URL is the way in.
 */
export async function serve(
  ctx: CommandContext,
  opts: { port: number },
): Promise<void> {
  const events = new EventBus();
  const runner = startRunner(ctx, events);
  const token = newToken();
  const app = createApp({
    store: ctx.store,
    agentsDir: ctx.agentsDir,
    token,
    port: opts.port,
    events,
  });
  await listenLocal(app, opts.port);
  ctx.out(`serving on http://127.0.0.1:${opts.port}/?token=${token}`);
  ctx.out("open that URL in a browser; Ctrl-C to stop");
  await pollForever(runner);
}

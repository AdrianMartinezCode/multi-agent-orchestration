import { randomUUID } from "node:crypto";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { setTimeout as sleep } from "node:timers/promises";
import { loadAgents } from "../agent.ts";
import { gate } from "../gate.ts";
import { NativeRunner } from "../loop.ts";
import { createModel, loadModelsConfig, type ModelAdapter } from "../model.ts";
import type { Store } from "../store.ts";
import { formatLogRow, formatOutcome } from "./format.ts";

export type CommandContext = {
  store: Store;
  agentsDir: string;
  out: (line: string) => void;
};

/** A short id for a new thread. */
const newThread = () => `t-${randomUUID().slice(0, 8)}`;

/** Enqueues a message from the human and prints its id and thread. */
export function send(
  ctx: CommandContext,
  agent: string,
  body: string,
  thread = newThread(),
): void {
  if (!existsSync(join(ctx.agentsDir, agent, "agent.md"))) {
    throw new Error(
      `unknown agent '${agent}' (no ${agent}/agent.md in ${ctx.agentsDir})`,
    );
  }
  if (!body.trim()) throw new Error("message body is empty");
  const msg = ctx.store.enqueue({
    thread,
    from: "human",
    to: agent,
    kind: "tell",
    body,
    hops: 0,
  });
  ctx.out(`${msg.id}  thread ${thread}`);
}

/** Prints messages, gate decisions and final turn texts, oldest first. */
export function log(
  ctx: CommandContext,
  opts: { thread?: string; limit?: number } = {},
): void {
  for (const row of ctx.store.log(opts)) {
    const line = formatLogRow(row);
    if (line) ctx.out(line);
  }
}

const POLL_MS = 1000;

/**
 * Recovers claimed messages, then runs turns: until idle with `once`, else polling
 * forever (Ctrl-C to stop; an interrupted turn is replayed on the next run).
 */
export async function run(
  ctx: CommandContext,
  opts: { once?: boolean } = {},
): Promise<void> {
  const recovered = ctx.store.recover();
  if (recovered > 0) ctx.out(`recovered ${recovered} unfinished message(s)`);

  const config = loadModelsConfig();
  const models = new Map<string, ModelAdapter>();
  const runner = new NativeRunner({
    store: ctx.store,
    gate,
    agents: new Map(loadAgents(ctx.agentsDir).map((a) => [a.id, a])),
    models: (alias) => {
      let model = models.get(alias);
      if (!model) {
        model = createModel(alias, config);
        models.set(alias, model);
      }
      return model;
    },
    onTurn: (o) => ctx.out(formatOutcome(o)),
  });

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
  for (;;) {
    if ((await runner.runOnce()) === "idle") await sleep(POLL_MS);
  }
}

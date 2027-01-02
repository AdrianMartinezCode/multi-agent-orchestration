// The commands of the CLI that write the database: open it, choose the command
// and join it to the modules it asks.

import { listTeamsCli } from "../adapters/in/cli/agent/list-teams.cli.ts";
import {
  type CliValues,
  cancelArguments,
  externalArguments,
  logOptions,
  runOptions,
  sendArguments,
  serveOptions,
  toPort,
  traceLimits,
} from "../adapters/in/cli/arguments.ts";
import type { MainIO } from "../adapters/in/cli/command-context.ts";
import { commandFailure } from "../adapters/in/cli/command-failure.ts";
import { external } from "../adapters/in/cli/external-caller/external-caller.commands.ts";
import { gate } from "../adapters/in/cli/gate/gate.commands.ts";
import {
  cancel,
  log,
  send,
} from "../adapters/in/cli/message/message.commands.ts";
import { listModelsCli } from "../adapters/in/cli/model/list-models.cli.ts";
import { usage } from "../adapters/in/cli/usage.ts";
import { UsageError } from "../adapters/in/cli/usage-error.ts";
import { systemIds } from "../adapters/out/system/ids.ts";
import { systemClock } from "../adapters/out/system/system-clock.ts";
import { adapterRegistry } from "../features/adapter-registry.ts";
import { ListLoadableRootsQuery } from "../features/plugins/queries/list-loadable-roots/list-loadable-roots.query.ts";
import { openCliContext } from "./cli-context.ts";
import { entityDeps, startExplainer } from "./deps.ts";
import { gateQueriesModule } from "./gate.module.ts";
import { messageEntries } from "./message.module.ts";
import {
  defaultModelsFile,
  modelCatalogOf,
  modelUsageModule,
} from "./model.module.ts";
import { run, serve } from "./run.ts";

export async function databaseCommand(
  command: string,
  rest: string[],
  values: CliValues,
  io: MainIO,
): Promise<number> {
  let limits: ReturnType<typeof traceLimits>;
  try {
    limits = traceLimits(values["trace-max-mb"], values["trace-max-days"]);
  } catch (e) {
    io.err(`error: ${(e as Error).message}\n\n${usage()}`);
    return 2;
  }
  const { ctx, store, events, message, externalCallers, entities, startTasks } =
    openCliContext(command, values, limits, io);
  try {
    switch (command) {
      case "send": {
        const sent = sendArguments(rest, values.thread);
        const { postHumanMessage } = messageEntries({
          message,
          store,
          ...entities,
          events,
          ids: systemIds,
        });
        send(postHumanMessage, sent, io.out);
        break;
      }
      case "run":
        await run(ctx, runOptions(values));
        break;
      case "serve":
        await serve(ctx, serveOptions(values));
        break;
      case "models":
        // Built with no plugin roots: this command lists core's agents alone.
        listModelsCli({
          ...modelUsageModule({
            catalog: modelCatalogOf(
              values.models ??
                defaultModelsFile(entities.projectRoot.definitionsDir),
              systemClock,
            ),
            listSpecs: entityDeps(ctx.agentsDir, []).agents.listSpecs,
          }),
          out: ctx.out,
        });
        break;
      case "teams":
        // Built with no plugin roots: this command shows core's alone.
        listTeamsCli(
          {
            getTeamRoster: entityDeps(ctx.agentsDir, []).agents.getTeamRoster,
            out: ctx.out,
          },
          values.json,
        );
        break;
      case "gate":
        await gate(
          {
            out: ctx.out,
            ...gateQueriesModule({ store, clock: systemClock, engine: null }),
            // The registry's plugins too, so `gate explain audio.mixer …` works (E6).
            explainAction: () =>
              startExplainer(
                values.agents,
                undefined,
                entities.listLoadableRoots.execute(
                  new ListLoadableRootsQuery(),
                ),
              ),
          },
          rest,
          { json: values.json, facts: values.fact ?? [] },
        );
        break;
      case "log":
        log(
          gateQueriesModule({ store, clock: systemClock, engine: null })
            .listLog,
          logOptions(values),
          io.out,
        );
        break;
      case "cancel":
        cancel(ctx.tasks.cancelThread, cancelArguments(rest), ctx.out);
        break;
      case "external": {
        const { action, name } = externalArguments(rest);
        external(
          { externalCallers, out: io.out },
          action,
          name,
          toPort(values.port),
          values.save,
          values["can-approve"],
        );
        break;
      }
      default: {
        // A feature's command (ADR 0128).
        const feature = adapterRegistry.cli.get(command);
        if (!feature) throw new UsageError(`unknown command '${command}'`);
        const code = await feature.run(
          {
            ...ctx,
            json: values.json,
            // --fact is the gate command's, a list; features read single flags.
            flags: { ...values, fact: undefined },
            err: io.err,
            taskDeps: startTasks,
          },
          rest,
        );
        return code ?? 0;
      }
    }
    return 0;
  } catch (e) {
    return commandFailure(e, io.err);
  } finally {
    store.close();
  }
}

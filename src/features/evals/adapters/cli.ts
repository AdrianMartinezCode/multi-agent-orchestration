import { UsageError } from "../../../adapters/cli/commands.ts";
import { fsDefinitions } from "../../../adapters/definitions/definitions.ts";
import { corePluginRoot } from "../../../core/domain/plugin-root.ts";
import type { CliCommand } from "../../adapter-types.ts";
import {
  registeredRoots,
  registryFileFor,
} from "../../plugins/adapters/wiring.ts";
import { scorecardLines } from "../app/render.ts";
import { parseSince, ScorecardsError, scorecardsView } from "../app/view.ts";
import { scorecardsInput } from "./scorecards.ts";

/** `pnpm cli evals scorecard [<target>] [--since <ISO or Nd>] [--json]`. */
export const EVALS_CLI: CliCommand = {
  name: "evals",
  usage:
    "evals scorecard [<target>]              scorecards of agents and teams: success, rating, policy, weeks, versions\n" +
    "      [--since <ISO or Nd>] [--json]    (target: an agent id or team:<id>; none = all)",
  run(ctx, rest) {
    const [sub, target, ...extra] = rest;
    if (sub !== "scorecard" || extra.length > 0) {
      throw new UsageError("evals needs: scorecard [<target>]");
    }
    const since = ctx.flags.since;
    if (since !== undefined && typeof since !== "string") {
      throw new UsageError("--since needs a value");
    }
    let view: ReturnType<typeof scorecardsView>;
    try {
      // The registry's plugins too, so a plugin agent has a scorecard (E6).
      const definitions = fsDefinitions(
        ctx.agentsDir,
        ctx.db === ":memory:"
          ? []
          : registeredRoots(
              registryFileFor(ctx.db),
              corePluginRoot(ctx.agentsDir).serverRoot,
            ),
      );
      view = scorecardsView(scorecardsInput(definitions, ctx.store.evals), {
        ...(target && { target }),
        since: parseSince(since, Date.now()),
      });
    } catch (e) {
      if (e instanceof ScorecardsError && e.code === "bad_request") {
        throw new UsageError(e.message);
      }
      throw e;
    }
    for (const e of view.errors) {
      ctx.err(`${e.file}${e.field ? ` ${e.field}` : ""}: ${e.problem}`);
    }
    // A named target whose profile is not there has no scorecard to show.
    if (target && view.scorecards.length === 0) return 1;
    if (ctx.json) {
      ctx.out(JSON.stringify(view, null, 2));
      return;
    }
    view.scorecards.forEach((card, i) => {
      if (i > 0) ctx.out("");
      for (const line of scorecardLines(card)) ctx.out(line);
    });
    if (view.scorecards.length === 0) ctx.out("no scorecards");
  },
};

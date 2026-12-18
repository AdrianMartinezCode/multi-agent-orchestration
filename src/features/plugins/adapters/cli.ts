import { UsageError } from "../../../adapters/cli/commands.ts";
import type { CliCommand } from "../../adapter-types.ts";
import { disable, enable } from "../app/enable.ts";
import { list } from "../app/list.ts";
import { register } from "../app/register.ts";
import { trust, untrust } from "../app/trust.ts";
import { unregister } from "../app/unregister.ts";
import { validate } from "../app/validate.ts";
import { pluginsDeps, registryFileFor } from "./wiring.ts";

const USAGE = `plugins [--json]                        projects whose agents this server loads (trust, agents, errors)
  plugins add <repo> [--workspace <dir>]  register a git repo under ~ with .agentbus/plugin.md (untrusted)
  plugins remove <id> [--force]           forget it; with open tasks it refuses, --force cancels them
  plugins enable|disable <id>             load or stop loading its agents
  plugins trust|untrust <id>              pin the hash of its agent.ts code, or forget it (CLI only)
  plugins validate <repo|id> [--json]     what loading it says, without registering`;

/** `pnpm cli plugins ...` (ADR 0154, epic E2): the only way to trust a plugin. */
export const PLUGINS_CLI: CliCommand[] = [
  {
    name: "plugins",
    usage: USAGE,
    run: (ctx, args) => {
      const deps = pluginsDeps({
        file: registryFileFor(ctx.db),
        serverRoot: ctx.definitions.root.serverRoot,
        store: ctx.store,
      });
      const [action, ...rest] = args;
      const one = (what: string): string => {
        const [id] = rest;
        if (!id || rest.length > 1) throw new UsageError(`${what} needs <id>`);
        return id;
      };
      switch (action) {
        case undefined:
          return show(ctx, list(deps), ctx.json);
        case "add": {
          const [repo] = rest;
          if (!repo || rest.length > 1) {
            throw new UsageError("plugins add needs <repo>");
          }
          const w = ctx.flags.workspace;
          const entry = register(deps, {
            path: repo,
            ...(Array.isArray(w) && { workspaces: w }),
          });
          ctx.out(
            `added ${entry.id} (${entry.path}), untrusted: its agent.ts code stays off until pnpm cli plugins trust ${entry.id}`,
          );
          return;
        }
        case "remove": {
          const id = one("plugins remove");
          const { cancelled } = unregister(deps, id, {
            force: ctx.flags.force === true,
          });
          ctx.out(
            cancelled.length > 0
              ? `removed ${id}; cancelled ${cancelled.length} task(s): ${cancelled.join(", ")}`
              : `removed ${id}`,
          );
          return;
        }
        case "enable":
        case "disable": {
          const id = one(`plugins ${action}`);
          (action === "enable" ? enable : disable)(deps, id);
          ctx.out(`${action}d ${id}`);
          return;
        }
        case "trust": {
          const id = one("plugins trust");
          const { files, hash } = trust(deps, id);
          ctx.out(
            files.length > 0
              ? `trusted ${id}: pinned ${files.length} file(s)`
              : `trusted ${id}: no agent.ts, events.json or code to pin`,
          );
          for (const f of files) ctx.out(`  ${f}`);
          ctx.out(`hash: ${hash}`);
          return;
        }
        case "untrust": {
          const id = one("plugins untrust");
          untrust(deps, id);
          ctx.out(`untrusted ${id}`);
          return;
        }
        case "validate": {
          const target = one("plugins validate");
          const v = validate(deps, target);
          if (ctx.json) ctx.out(JSON.stringify(v, null, 2));
          else {
            ctx.out(
              `${v.id ?? "no valid manifest"}  (${v.path})  trust: ${v.trust}`,
            );
            ctx.out(`  agents: ${v.agents.join(", ") || "none"}`);
            for (const e of v.errors) ctx.out(`  error: ${issue(e)}`);
            if (v.errors.length === 0) ctx.out("  ok");
          }
          return v.errors.length > 0 ? 1 : 0;
        }
        default:
          throw new UsageError(`unknown plugins command '${action}'`);
      }
    },
  },
];

const issue = (e: { file: string; field: string | null; problem: string }) =>
  `${e.file}${e.field ? ` "${e.field}"` : ""}: ${e.problem}`;

function show(
  ctx: { out: (line: string) => void },
  plugins: ReturnType<typeof list>,
  json: boolean,
): void {
  if (json) {
    ctx.out(JSON.stringify({ plugins }));
    return;
  }
  if (plugins.length === 0) ctx.out("plugins: none");
  for (const p of plugins) {
    ctx.out(
      `${p.id}  ${p.enabled ? "enabled" : "disabled"}  trust: ${p.trust}  (${p.path})`,
    );
    if (p.broken) ctx.out(`  broken: ${p.broken}`);
    else ctx.out(`  agents: ${p.agents.join(", ") || "none"}`);
    for (const e of p.errors) ctx.out(`  error: ${issue(e)}`);
  }
}

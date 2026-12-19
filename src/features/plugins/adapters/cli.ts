import { mkdirSync, writeFileSync } from "node:fs";
import { dirname, resolve } from "node:path";
import { UsageError } from "../../../adapters/cli/commands.ts";
import type { CliCommand } from "../../adapter-types.ts";
import { disable, enable } from "../app/enable.ts";
import { type PluginFormat, pluginFormat } from "../app/format.ts";
import { list } from "../app/list.ts";
import { register } from "../app/register.ts";
import { scaffold } from "../app/scaffold.ts";
import { trust, untrust } from "../app/trust.ts";
import { unregister } from "../app/unregister.ts";
import { validate } from "../app/validate.ts";
import { pluginsDeps, registryFileFor } from "./wiring.ts";

const USAGE = `plugins [--json]                        projects whose agents this server loads (trust, agents, errors)
  plugins add <repo> [--workspace <dir>]  register a git repo under ~ with .agentbus/plugin.md (untrusted)
  plugins remove <id> [--force]           forget it; with open tasks it refuses, --force cancels them
  plugins enable|disable <id>             load or stop loading its agents
  plugins trust|untrust <id>              pin the hash of its agent.ts code, or forget it (CLI only)
  plugins validate <repo|id> [--json]     what loading it says, without registering
  plugins format [--json]                 how to write a plugin: layout, manifest, load errors, limits, rule catalogue
  plugins scaffold <repo> --id <id> [<agent>...]  write the starting files into <repo>/.agentbus (never overwrites)`;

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
        case "format": {
          if (rest.length > 0)
            throw new UsageError("plugins format takes no argument");
          const f = pluginFormat(deps);
          if (ctx.json) ctx.out(JSON.stringify(f));
          else for (const line of formatLines(f)) ctx.out(line);
          return;
        }
        case "scaffold": {
          const [repo, ...agents] = rest;
          const id = ctx.flags.id;
          if (!repo || typeof id !== "string") {
            throw new UsageError("plugins scaffold needs <repo> and --id <id>");
          }
          const made = scaffold(deps, { repo: resolve(repo), id, agents });
          if (made.existing.length > 0) {
            throw new Error(
              `not overwriting ${made.existing.length} existing file(s): ${made.existing.join(", ")}`,
            );
          }
          for (const f of made.files) {
            mkdirSync(dirname(f.path), { recursive: true });
            writeFileSync(f.path, f.content);
            ctx.out(`wrote ${f.path}`);
          }
          ctx.out(
            `next: edit the files, then pnpm cli plugins validate ${made.repo} and pnpm cli plugins add ${made.repo}`,
          );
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
            for (const w of v.warnings) ctx.out(`  warning: ${issue(w)}`);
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

/** `plugins format` as text: the sections of `plugin_format`, one per heading. */
function formatLines(f: PluginFormat): string[] {
  return [
    "Layout (in the repo):",
    ...f.layout.map((l) => `  ${l.path}\n    ${l.what}`),
    "",
    "Manifest (.agentbus/plugin.md frontmatter):",
    ...f.manifest.map(
      (m) =>
        `  ${m.field}${m.required ? " (required)" : ""}: ${m.type}\n    ${m.meaning}`,
    ),
    "",
    "A plugin or an agent fails to load when:",
    ...f.loadErrors.map((e) => `  - ${e}`),
    "",
    "Frontmatter limits for a plugin's agents:",
    ...f.frontmatterLimits.map((e) => `  - ${e}`),
    "",
    "Rules a rules: entry may name:",
    ...Object.entries(f.rules).map(([name, r]) => {
      const rule = r as {
        params: { name: string; type: string }[];
        strengths: string[];
        means: string;
      };
      const params = rule.params.map((p) => `${p.name}: ${p.type}`).join(", ");
      return `  ${name}(${params})  [${rule.strengths.join(", ")}]\n    ${rule.means}`;
    }),
  ];
}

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

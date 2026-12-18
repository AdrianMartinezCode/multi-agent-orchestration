// What the plugin tools do, once their arguments are read: shared by the tools
// of outside sessions (`mcp.ts`) and of agents with `manages_plugins`
// (`tools.ts`, ADR 0160), so both refuse in the same words.
import { isAbsolute } from "node:path";
import { type PluginsEnv } from "../../../core/app/act.ts";
import type { PluginsDeps } from "../app/deps.ts";
import { pluginFormat } from "../app/format.ts";
import { list } from "../app/list.ts";
import { register } from "../app/register.ts";
import { scaffold } from "../app/scaffold.ts";
import { validate } from "../app/validate.ts";
import { absolute, bad, optionalText, refusing, text } from "./args.ts";
import { diskSource, pluginsDeps } from "./wiring.ts";

/** The use cases' deps, or the refusal of a server with no registry. */
export type Registry = () => PluginsDeps;

const NO_REGISTRY =
  "this server has no plugin registry (it runs without a database file); use the server started with `pnpm cli serve`";

/** The use cases' deps for a registry's inputs; a server without one (a sandbox) says so. */
export function registryOf(env: PluginsEnv | undefined): Registry {
  return () => (env ? pluginsDeps(env) : bad(NO_REGISTRY));
}

export const formatOp = () => pluginFormat({ source: diskSource() });

export function scaffoldOp(args: Record<string, unknown>) {
  const { agents } = args;
  if (
    agents !== undefined &&
    (!Array.isArray(agents) || agents.some((a) => typeof a !== "string"))
  ) {
    bad("agents must be a list of strings");
  }
  return refusing(() =>
    scaffold(
      { source: diskSource() },
      {
        repo: absolute(args, "repo"),
        id: text(args, "id"),
        ...(Array.isArray(agents) && { agents: agents as string[] }),
      },
    ),
  );
}

export function validateOp(args: Record<string, unknown>, registry: Registry) {
  const repo = optionalText(args, "repo");
  const id = optionalText(args, "id");
  if ((repo === undefined) === (id === undefined)) {
    bad("give exactly one of repo or id");
  }
  const target = repo ?? (id as string);
  if (repo !== undefined && !isAbsolute(repo)) {
    bad(`repo must be an absolute path, got '${repo}'`);
  }
  return refusing(() => validate(registry(), target));
}

export const listOp = (registry: Registry) => ({ plugins: list(registry()) });

export const registerOp = (repo: string, registry: Registry) =>
  refusing(() => register(registry(), { path: repo }));

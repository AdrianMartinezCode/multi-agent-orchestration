import { isAbsolute, join } from "node:path";
import { PluginError } from "../domain/plugin.ts";
import { scaffoldFiles } from "../domain/scaffold.ts";
import type { PluginsDeps } from "./deps.ts";

export type Scaffold = {
  repo: string;
  /** Absolute paths below `<repo>/.agentbus/`, with the text to write. */
  files: { path: string; content: string }[];
  /** The paths among `files` that already exist: writing them would overwrite. */
  existing: string[];
};

/**
 * The starting files of a plugin for `repo`. Writes nothing: `scaffold_plugin`
 * hands them to the session, `plugins scaffold` writes them.
 */
export function scaffold(
  deps: Pick<PluginsDeps, "source">,
  req: { repo: string; id: string; agents?: string[] },
): Scaffold {
  if (!isAbsolute(req.repo)) {
    throw new PluginError(
      "bad_manifest",
      `repo must be an absolute path, got '${req.repo}'`,
    );
  }
  const base = join(req.repo, ".agentbus");
  const files = scaffoldFiles(deps.source.template(), {
    id: req.id,
    agents: req.agents ?? [],
  }).map((f) => ({ path: join(base, f.path), content: f.content }));
  return {
    repo: req.repo,
    files,
    existing: files.map((f) => f.path).filter((p) => deps.source.exists(p)),
  };
}

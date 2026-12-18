// A repo's plugin read from disk: git state, the home folder, the manifest, the
// pinned code and what loading it says (ADR 0154). Reuses the E1b loaders.
import {
  existsSync,
  readdirSync,
  readFileSync,
  realpathSync,
  statSync,
} from "node:fs";
import { join, resolve, sep } from "node:path";
import { scopeOf } from "../../../adapters/definitions/agent-names.ts";
import { loadAgents } from "../../../adapters/definitions/agents.ts";
import { trustOf } from "../../../adapters/definitions/plugin-checks.ts";
import {
  pluginCodeFiles,
  pluginCodeHash,
} from "../../../adapters/definitions/plugin-code.ts";
import { readPluginManifest } from "../../../adapters/definitions/plugin-manifest.ts";
import { loadPlugins } from "../../../adapters/definitions/plugins.ts";
import { loadTeams } from "../../../adapters/definitions/teams.ts";
import { listWorkflows } from "../../../adapters/definitions/workflow-listing.ts";
import { AgentConfigError } from "../../../core/domain/agent-config/errors.ts";
import { within } from "../../../core/domain/plugin-code.ts";
import type { PluginRoot } from "../../../core/domain/plugin-root.ts";
import {
  definitionsDirOf,
  PluginError,
  type PluginIssue,
} from "../domain/plugin.ts";
import type { TemplateFile } from "../domain/scaffold.ts";
import type {
  Inspection,
  ManifestInfo,
  PluginSource,
} from "../ports/source.ts";

/** The error as file, field and the problem alone (the message repeats the first two). */
function issueOf(err: unknown, fallbackFile: string): PluginIssue {
  if (err instanceof AgentConfigError) {
    const head = `${err.file}: ${err.field ? `"${err.field}" ` : ""}`;
    return {
      file: err.file,
      field: err.field,
      problem: err.message.startsWith(head)
        ? err.message.slice(head.length)
        : err.message,
    };
  }
  return { file: fallbackFile, field: null, problem: (err as Error).message };
}

export class DiskPluginSource implements PluginSource {
  /** `home` is the human's home folder: `os.homedir()`, or a temp folder in a test. */
  constructor(private readonly opts: { home: string }) {}

  exists(path: string): boolean {
    return existsSync(path);
  }

  isGitRepo(repo: string): boolean {
    return existsSync(join(repo, ".git"));
  }

  insideHome(path: string): boolean {
    const real = (p: string) => (existsSync(p) ? realpathSync(p) : resolve(p));
    return within(real(this.opts.home), real(path));
  }

  manifest(repo: string): ManifestInfo {
    const defs = definitionsDirOf(repo);
    const file = join(defs, "plugin.md");
    if (!existsSync(file)) {
      throw new PluginError(
        "no_manifest",
        `${file} not found: a plugin repo needs .agentbus/plugin.md`,
      );
    }
    try {
      const m = readPluginManifest(defs);
      return { id: m.id, name: m.name, version: m.version };
    } catch (err) {
      throw new PluginError("bad_manifest", (err as Error).message);
    }
  }

  pinned(repo: string): { files: string[]; hash: string } {
    const defs = definitionsDirOf(repo);
    return { files: pluginCodeFiles(defs), hash: pluginCodeHash(defs) };
  }

  trustOf(repo: string, trustedHash: string) {
    if (!existsSync(definitionsDirOf(repo))) {
      return trustedHash ? "stale" : "none";
    }
    return trustOf(rootOf(repo, repo, trustedHash));
  }

  inspect(repo: string, serverRoot: string, trustedHash: string): Inspection {
    const root = rootOf(repo, serverRoot, trustedHash);
    const load = loadPlugins([root]);
    const errors = load.errors.map((e) =>
      issueOf(e, join(root.definitionsDir, "plugin.md")),
    );
    const plugin = load.plugins[0];
    if (!plugin) return { manifest: null, agents: [], errors };
    const scope = scopeOf(plugin, join(serverRoot, "agents"));
    const agents: string[] = [];
    const agentFolders = existsSync(plugin.agentsDir)
      ? loadAgents(plugin.agentsDir, undefined, root, scope)
      : [];
    for (const agent of agentFolders) {
      try {
        agents.push(agent.load().id);
      } catch (err) {
        errors.push(issueOf(err, plugin.agentsDir));
      }
    }
    for (const e of loadTeams(plugin.agentsDir, undefined, scope).errors) {
      errors.push(issueOf(e, plugin.agentsDir));
    }
    for (const e of listWorkflows(plugin.agentsDir, scope).errors) {
      errors.push({ file: e.file, field: null, problem: e.message });
    }
    const { id, name, version } = plugin.manifest;
    return { manifest: { id, name, version }, agents, errors };
  }

  template(): TemplateFile[] {
    return (readdirSync(TEMPLATE_DIR, { recursive: true }) as string[])
      .filter((f) => statSync(join(TEMPLATE_DIR, f)).isFile())
      .map((f) => ({
        path: f.split(sep).join("/"),
        content: readFileSync(join(TEMPLATE_DIR, f), "utf8"),
      }));
  }

  catalogue(): Record<string, unknown> {
    return JSON.parse(readFileSync(CATALOGUE_FILE, "utf8"));
  }
}

// The template and the catalogue ship with this code, not with a server's data.
const CODE_ROOT = join(import.meta.dirname, "..", "..", "..", "..");
const TEMPLATE_DIR = join(CODE_ROOT, "templates", "plugin", ".agentbus");
const CATALOGUE_FILE = join(CODE_ROOT, "rules", "lib", "catalogue.json");

function rootOf(
  repo: string,
  serverRoot: string,
  trustedHash: string,
): PluginRoot {
  return {
    definitionsDir: definitionsDirOf(repo),
    repoDir: repo,
    serverRoot,
    ...(trustedHash && { trustedHash }),
  };
}

// What a trusted plugin agent's code is loaded from (ADR 0154): a copy of the
// plugin's pinned code files in `<server>/data/plugin-code/<plugin>/<hash>/`,
// re-hashed after copying, so a file that changes between the hash check and
// the import never reaches the import. The import runs under the resolve hook
// of plugin-import-guard.ts, so the code can reach nothing outside the copy
// but `node:*`. Per server (ADR 0099): the cache is under the server's root,
// not in the plugin's repo. Copies of older hashes stay until removed by hand.
import { randomUUID } from "node:crypto";
import {
  existsSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { basename, dirname, join, relative } from "node:path";
import type { AgentCode } from "../../core/domain/agent-code.ts";
import { AgentConfigError } from "../../core/domain/agent-config/errors.ts";
import type { PluginRoot } from "../../core/domain/plugin-root.ts";
import { loadAgentCode } from "./agent-code.ts";
import {
  linkProblems,
  pluginCodeFiles,
  pluginCodeHash,
} from "./plugin-code.ts";
import { installImportGuard } from "./plugin-import-guard.ts";

/** The folder that holds the copy of the plugin's code pinned by `hash`. */
export function snapshotDirOf(
  serverRoot: string,
  pluginId: string,
  hash: string,
): string {
  return join(serverRoot, "data", "plugin-code", pluginId, hash);
}

/** Whether the code in `dir` hashes to `hash`; a missing or broken copy does not. */
function hashIs(dir: string, hash: string): boolean {
  try {
    return existsSync(dir) && pluginCodeHash(dir) === hash;
  } catch {
    return false;
  }
}

/**
 * The copy of the plugin's code at its trusted hash, made if it is not there.
 * Throws when the plugin has no trusted hash or its code no longer matches it.
 */
export function snapshotPluginCode(root: PluginRoot, pluginId: string): string {
  const pinned = root.trustedHash;
  if (!pinned) {
    throw new Error(
      `its code is not trusted: run \`plugins trust ${pluginId}\` after reading it`,
    );
  }
  const dest = snapshotDirOf(root.serverRoot, pluginId, pinned);
  if (hashIs(dest, pinned)) return dest;

  // No copy of code that reaches through a link: the copy would not hold what the import names.
  const bad = linkProblems(root.definitionsDir)[0];
  if (bad) {
    throw new Error(
      `${relative(root.definitionsDir, bad.file)}: ${bad.problem}`,
    );
  }
  const from = realpathSync(root.definitionsDir);
  mkdirSync(dirname(dest), { recursive: true });
  const work = `${dest}.copy-${randomUUID()}`;
  try {
    for (const rel of pluginCodeFiles(root.definitionsDir)) {
      const to = join(work, rel);
      mkdirSync(dirname(to), { recursive: true });
      writeFileSync(to, readFileSync(join(from, rel)));
    }
    if (pluginCodeHash(work) !== pinned) {
      throw new Error(
        `its code changed since it was trusted (stale hash): read it and run \`plugins trust ${pluginId}\` again`,
      );
    }
    rmSync(dest, { recursive: true, force: true });
    try {
      renameSync(work, dest);
    } catch (err) {
      // Another load made the copy first; it is good when its hash is the pinned one.
      if (!hashIs(dest, pinned)) throw err;
    }
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
  return dest;
}

/**
 * The tools and hooks of a trusted plugin agent's `agent.ts`, imported from the
 * copy of the plugin's code under the import guard. Throws `AgentConfigError`
 * naming the agent's own `agent.ts`; no agent but this one is affected.
 */
export async function loadPluginAgentCode(
  root: PluginRoot,
  pluginId: string,
  agentDir: string,
): Promise<AgentCode> {
  const file = join(agentDir, "agent.ts");
  let snapshot: string;
  try {
    snapshot = snapshotPluginCode(root, pluginId);
  } catch (err) {
    throw new AgentConfigError(file, null, (err as Error).message);
  }
  installImportGuard();
  const inSnapshot = join(snapshot, "agents", basename(agentDir));
  try {
    return await loadAgentCode(inSnapshot);
  } catch (err) {
    if (!(err instanceof AgentConfigError)) throw err;
    // Name the agent's own file, not its copy.
    const prefix = `${err.file}: ${err.field ? `"${err.field}" ` : ""}`;
    throw new AgentConfigError(
      file,
      err.field,
      err.message.slice(prefix.length),
    );
  }
}

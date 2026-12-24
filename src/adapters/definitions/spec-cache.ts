// Agent specs reused until a file they are built from changes (ADR 0176). The
// gate asks for every spec on each decision; reading and parsing them all was
// most of a decision's cost. The signature is taken before the read, so an edit
// made during a read changes the next signature and is read then. A read is
// kept only once the newest file is older than RACY_MARGIN_MS.
import { readdirSync, statSync } from "node:fs";
import { dirname, join } from "node:path";
import {
  corePluginRoot,
  type PluginRoots,
  rootsNow,
} from "../../core/domain/plugin-root.ts";
import { USER_FILE } from "../../core/domain/prompt-files.ts";
import { teamsDirFor } from "../../core/domain/team.ts";
import type { AgentSpec } from "../../core/domain/types.ts";
import { loadAllSpecs } from "./agents.ts";
import { defaultMemoryRoot } from "./memory-root.ts";

/**
 * A file stamped this close to the moment the signature was taken (or after it)
 * may still be written to with the same inode, size, mtime and ctime, because
 * timestamps move by a kernel tick: on this machine 1501 of 2000 back-to-back
 * same-size writes shared all four. Specs read in that window are returned but
 * not kept. 2 s also covers filesystems with a 1 to 2 s timestamp resolution.
 */
export const RACY_MARGIN_MS = 2000;

/** Deeper than this is a symlink loop, or not a definitions folder: no signature. */
const MAX_DEPTH = 32;

/** A signature, and the newest mtime or ctime (ms) among the entries it signs. */
export type Signature = { sig: string; newest: number };

/** `path` and everything below it: inode, size, mtime and ctime; a missing path is `-`. */
function stampTree(
  path: string,
  out: string[],
  seen: { newest: number },
  depth = 0,
): void {
  let st: ReturnType<typeof statSync>;
  try {
    st = statSync(path);
  } catch (err) {
    const code = (err as NodeJS.ErrnoException).code;
    if (code === "ENOENT" || code === "ENOTDIR") {
      out.push(`${path}:-`);
      return;
    }
    throw err;
  }
  out.push(`${path}:${st.ino}:${st.size}:${st.mtimeMs}:${st.ctimeMs}`);
  seen.newest = Math.max(seen.newest, st.mtimeMs, st.ctimeMs);
  if (!st.isDirectory()) return;
  if (depth >= MAX_DEPTH) throw new Error(`${path}: too deep to sign`);
  for (const name of readdirSync(path).sort()) {
    stampTree(join(path, name), out, seen, depth + 1);
  }
}

/**
 * Every input of `loadAllSpecs`: the plugin roots themselves (paths and trusted
 * hash), core's agents, teams, workflows, shared skills and user folders, each
 * plugin's whole definitions folder and user folder, and the memory folder the
 * feature context reads role notes from. Throws when a folder cannot be read.
 */
export function specsSignature(
  agentsDir: string,
  pluginRoots: PluginRoots,
  memoryRoot: string = defaultMemoryRoot(),
): Signature {
  const core = corePluginRoot(agentsDir);
  const roots = rootsNow(pluginRoots);
  const out: string[] = [JSON.stringify(roots)];
  const trees = [
    agentsDir,
    join(core.definitionsDir, "agents"),
    teamsDirFor(agentsDir),
    join(core.definitionsDir, "workflows"),
    join(core.definitionsDir, "shared"),
    dirname(join(core.serverRoot, USER_FILE)),
    memoryRoot,
    ...roots.flatMap((r) => [
      r.definitionsDir,
      dirname(join(r.serverRoot, USER_FILE)),
    ]),
  ];
  const seen = { newest: 0 };
  for (const tree of trees) stampTree(tree, out, seen);
  return { sig: out.join("\n"), newest: seen.newest };
}

/**
 * `load()` again only when `sign().sig` changes; each call gets its own copy,
 * so a caller that changes a spec cannot change the next caller's. When
 * `sign()` throws, a full read, and nothing is kept.
 */
export function cachedSpecs(
  sign: () => Signature,
  load: () => AgentSpec[],
  now: () => number = Date.now,
): () => AgentSpec[] {
  let cached: { sig: string; specs: AgentSpec[] } | null = null;
  return () => {
    const at = now(); // before the walk, so a write during it is not "old"
    let signed: Signature;
    try {
      signed = sign();
    } catch {
      cached = null;
      return load();
    }
    if (cached?.sig === signed.sig) return structuredClone(cached.specs);
    cached = null;
    const specs = load();
    // Too new to trust (or from the future): the next call reads again.
    if (at - signed.newest > RACY_MARGIN_MS) {
      cached = { sig: signed.sig, specs };
      return structuredClone(specs);
    }
    return specs;
  };
}

/** `loadAllSpecs` over these folders, read again only after one of its inputs changes. */
export function specLoader(
  agentsDir: string,
  pluginRoots: PluginRoots,
  memoryRoot?: string,
  load: () => AgentSpec[] = () =>
    loadAllSpecs(agentsDir, pluginRoots, memoryRoot),
  now: () => number = Date.now,
): () => AgentSpec[] {
  return cachedSpecs(
    () => specsSignature(agentsDir, pluginRoots, memoryRoot),
    load,
    now,
  );
}

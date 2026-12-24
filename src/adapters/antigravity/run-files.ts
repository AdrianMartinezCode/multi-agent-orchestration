// The two files that point agy at our gate and our agentbus, in a private temp
// folder of their own that `--add-dir` loads; nothing goes in the worktree
// (docs/plan/antigravity-cli/spec.md, "Config files").
import { createHash } from "node:crypto";
import {
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const HOOK_SCRIPT = fileURLToPath(new URL("./gate-hook.mjs", import.meta.url));
/** agy's limit on the hook; the script's own deadline is 20 s. */
const HOOK_TIMEOUT_SECONDS = 30;
/** The gate denies every agent a path with this in it (rules/features/tools.pl). */
const PREFIX = "agentbus-agy-";
/** The folder agy reads in an added directory, and what we put in it. */
const CONFIG = ".agents";
const HOOKS = "hooks.json";
const MCP = "mcp_config.json";

export type RunFiles = {
  /** The `--add-dir` value. */
  dir: string;
  /** What agy runs before each tool, through `sh`. */
  command: string;
  /** Of the files as written. */
  hash: string;
};

const quote = (s: string) => `'${s.replaceAll("'", `'\\''`)}'`;

/**
 * The hook's shell command. The script always exits 0, so the deny after `||`
 * is for when it cannot run at all, which agy would let pass.
 */
function hookCommand(port: number): string {
  const deny = { decision: "deny", reason: "the gate hook could not run" };
  return `${quote(process.execPath)} ${quote(HOOK_SCRIPT)} ${port} || printf %s ${quote(JSON.stringify(deny))}`;
}

/**
 * agy's `hooks.json`, as https://antigravity.google/docs/hooks describes it
 * (read 2026-12-24): a hook name, its event, and command handlers for the
 * tools `matcher` names.
 */
const hooksJson = (command: string) => ({
  "agentbus-gate": {
    PreToolUse: [
      {
        matcher: "*",
        hooks: [{ type: "command", command, timeout: HOOK_TIMEOUT_SECONDS }],
      },
    ],
  },
});

/** agy does not expand `${VAR}` here, so the token is written out. */
const mcpJson = (port: number, token: string) => ({
  mcpServers: {
    bus_turn: {
      serverUrl: `http://127.0.0.1:${port}/mcp`,
      headers: { Authorization: `Bearer ${token}` },
    },
  },
});

/**
 * One digest of the files in `dir`; null unless they are the two real files,
 * alone, in real folders (agy silently skips a symlinked one).
 */
export function hashRunFiles(dir: string): string | null {
  try {
    const config = join(dir, CONFIG);
    if (![dir, config].every((d) => lstatSync(d).isDirectory())) return null;
    const names = readdirSync(config).sort();
    if (names.join("/") !== `${HOOKS}/${MCP}`) return null;
    const hash = createHash("sha256");
    for (const name of names) {
      const path = join(config, name);
      if (!lstatSync(path).isFile()) return null;
      hash.update(`${name}\0`).update(readFileSync(path)).update("\0");
    }
    return hash.digest("hex");
  } catch {
    return null;
  }
}

export const runFilesUnchanged = (files: RunFiles): boolean =>
  hashRunFiles(files.dir) === files.hash;

export function removeRunFiles(dir: string): void {
  rmSync(dir, { recursive: true, force: true });
}

/**
 * Writes fresh run files for one turn into a new temp folder, readable by the
 * owner only. The token is in `mcp_config.json` alone: the hook reads it from
 * AGENT_TURN_TOKEN, so it is on no command line.
 */
export function writeRunFiles({
  port,
  token,
}: {
  port: number;
  token: string;
}): RunFiles {
  const dir = mkdtempSync(join(tmpdir(), PREFIX));
  try {
    const config = join(dir, CONFIG);
    mkdirSync(config, { mode: 0o700 });
    const write = (name: string, value: object) =>
      writeFileSync(join(config, name), `${JSON.stringify(value, null, 2)}\n`, {
        mode: 0o600,
        flag: "wx",
      });
    const command = hookCommand(port);
    write(HOOKS, hooksJson(command));
    write(MCP, mcpJson(port, token));
    const hash = hashRunFiles(dir);
    if (hash === null) throw new Error(`cannot write the run files in ${dir}`);
    return { dir, command, hash };
  } catch (err) {
    removeRunFiles(dir);
    throw err;
  }
}

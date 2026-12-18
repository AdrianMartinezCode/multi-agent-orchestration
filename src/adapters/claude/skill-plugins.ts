// The folders Claude Code loads an agent's skills from (ADR 0078, 0127, 0155).
// Claude names a local plugin after its folder, so a plugin's skills are copied
// to `<server>/data/plugin-skills/<name>/skills/<skill>/`, a folder named for
// the skill name the prompt and the gate use: two plugins' `shared/` folders
// are both `shared` to Claude, and their same-named skills would collapse into
// one. Only the skills the agent lists are copied, and no symlink; the shared
// copy is per agent (`.shared/<agent id>/shared.<plugin>`), because agents of
// one plugin list different subsets and run in parallel. Core agents
// need no copy: their folders are named for them.
import { createHash, randomUUID } from "node:crypto";
import {
  cpSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import type { AgentSpec } from "../../core/domain/agent-spec.ts";
import { pluginSharedFolder, skillPlugins } from "../../core/domain/skills.ts";

type Item = { name: string; from: string };

const STAMP = ".staged";
/** The folder of `data/plugin-skills` holding the per-agent shared copies; no agent id starts with a dot. */
const SHARED = ".shared";

/** The files below `dir` (not links) by path and content, as one digest. */
function digestOf(items: Item[]): string {
  const all = createHash("sha256");
  const walk = (name: string, at: string, rel: string): void => {
    for (const e of readdirSync(at, { withFileTypes: true }).sort((a, b) =>
      a.name < b.name ? -1 : 1,
    )) {
      if (e.isSymbolicLink()) continue;
      const path = join(at, e.name);
      if (e.isDirectory()) walk(name, path, `${rel}/${e.name}`);
      else all.update(`${name}${rel}/${e.name}\0${readFileSync(path)}\n`);
    }
  };
  for (const { name, from } of items) walk(name, from, "");
  return all.digest("hex");
}

/**
 * `dest` as a plugin folder holding `items` under `skills/`, copied if it is
 * not already a copy of the same files. Built beside it and renamed in, so a
 * run that starts meanwhile never reads a half-copied skill.
 */
function stage(dest: string, items: Item[]): string {
  const stamp = JSON.stringify({
    skills: items.map((i) => i.name),
    digest: digestOf(items),
  });
  const stampFile = join(dest, STAMP);
  if (existsSync(stampFile) && readFileSync(stampFile, "utf8") === stamp) {
    return dest;
  }
  mkdirSync(dirname(dest), { recursive: true });
  const work = `${dest}.copy-${randomUUID()}`;
  const aside = `${dest}.old-${randomUUID()}`;
  try {
    for (const { name, from } of items) {
      cpSync(from, join(work, "skills", name), {
        recursive: true,
        filter: (src) => !lstatSync(src).isSymbolicLink(),
      });
    }
    writeFileSync(join(work, STAMP), stamp);
    // The old copy moves aside and is deleted after the new one is in place, so
    // the folder is absent only between two renames, not while it is deleted.
    if (existsSync(dest)) renameSync(dest, aside);
    try {
      renameSync(work, dest);
    } catch (err) {
      // Another run made the same copy first.
      if (!existsSync(stampFile)) throw err;
    }
  } finally {
    rmSync(work, { recursive: true, force: true });
    rmSync(aside, { recursive: true, force: true });
  }
  return dest;
}

/**
 * The plugin folders to hand Claude for the agent's skills. A core agent's:
 * its folder and core's `shared/`. A plugin agent's: copies named `<agent id>`
 * (its own skills) and `shared.<plugin>` (the plugin's shared ones), and core's
 * `shared/` for a `shared:<name>` it lists.
 */
export function claudeSkillPlugins(spec: AgentSpec): string[] {
  const skills = spec.skills ?? [];
  if (!spec.plugin || !spec.serverRoot) return skillPlugins(spec.dir, skills);
  const base = join(spec.serverRoot, "data", "plugin-skills");
  const prefix = `shared:${spec.plugin}.`;
  const own = skills.filter((s) => !s.shared);
  const mine = skills.filter((s) => s.shared && s.name.startsWith(prefix));
  const core = skills.filter((s) => s.shared && !s.name.startsWith(prefix));
  return [
    ...(own.length > 0
      ? [
          stage(
            join(base, spec.id),
            own.map((s) => ({
              name: s.name,
              from: join(spec.dir, "skills", s.name),
            })),
          ),
        ]
      : []),
    ...new Set(core.flatMap((s) => (s.sharedDir ? [s.sharedDir] : []))),
    ...(mine.length > 0
      ? [
          stage(
            // One per agent: each lists its own subset, and agents run in parallel.
            join(base, SHARED, spec.id, pluginSharedFolder(spec.plugin)),
            mine.map((s) => ({
              name: s.name.slice(prefix.length),
              from: join(
                s.sharedDir ?? "",
                "skills",
                s.name.slice(prefix.length),
              ),
            })),
          ),
        ]
      : []),
  ];
}

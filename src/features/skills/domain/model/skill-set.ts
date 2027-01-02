// The skills one turn loads from disk, as one set
// (docs/plan/skill-store/epics.md, "Content hash" and "Folder on disk").

import type { ResolvedSkill } from "./skill-catalogue.ts";

export type SkillSetItem = {
  /** The plugin folder: the agent's id, or `shared`. */
  readonly folder: string;
  readonly skill: ResolvedSkill;
};

export type SkillSet = {
  readonly setHash: string;
  readonly items: readonly SkillSetItem[];
};

const SHARED = "shared";

/** Claude names a plugin after its folder, so these are the names of today. */
export function pluginFolderOf(agent: string, shared: boolean): string {
  return shared ? SHARED : agent;
}

/** A set's plugin folders, in the order Claude gets them: `shared` last. */
export function pluginFoldersOf(items: readonly SkillSetItem[]): string[] {
  const folders = [...new Set(items.map((item) => item.folder))].sort();
  return [
    ...folders.filter((folder) => folder !== SHARED),
    ...folders.filter((folder) => folder === SHARED),
  ];
}

/** The text whose SHA-256 is the set's hash, the same in any order of items. */
export function skillSetValue(items: readonly SkillSetItem[]): string {
  const lines = items.map(
    ({ folder, skill }) => `${folder}\0${skill.name}\0${skill.contentHash}\n`,
  );
  return `set-v1\n${[...new Set(lines)].sort().join("")}`;
}

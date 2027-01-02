// The skill sets on disk: `<root>/<setHash>/<plugin folder>/skills/<name>/…`.
// A set is written beside its place and renamed there, so its path never holds a
// half-written folder, and no link below the root is followed.
//
// A set that was changed is replaced whole: the old folder is renamed away and
// the new one renamed in, never repaired in place. A Claude that runs meanwhile
// opens its files by path, so it finds no file only between the two renames, and
// the written files from then on; a file it has already open stays readable.
import { randomUUID } from "node:crypto";
import { constants } from "node:fs";
import {
  chmod,
  lstat,
  lutimes,
  mkdir,
  readdir,
  readFile,
  rename,
  rm,
  writeFile,
} from "node:fs/promises";
import { dirname, join, resolve } from "node:path";
import { SkillRefusedError } from "../../../domain/errors/skill-refused.error.ts";
import type { ResolvedSkill } from "../../../domain/model/skill-catalogue.ts";
import { isSkillName } from "../../../domain/model/skill-ref.ts";
import {
  pluginFoldersOf,
  type SkillSet,
} from "../../../domain/model/skill-set.ts";
import type { SkillFile } from "../../../domain/model/skill-version.ts";
import type { SkillCacheGateway } from "../../../ports/out/skill-cache.gateway.ts";
import type { SkillContentGateway } from "../../../ports/out/skill-content.gateway.ts";

const SET = /^[0-9a-f]{64}$/;
const TEMPORARY = /^\.[0-9a-f]{64}-[0-9a-f-]{36}$/;
const DAY_MS = 24 * 60 * 60 * 1000;
/** How often a set is renamed in while other processes put theirs there. */
const ATTEMPTS = 3;

// A BOM stays in the text: it is part of the file.
const decoder = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });

/** What a set holds: plugin folder, then skill name. */
type Wanted = ReadonlyMap<string, ReadonlyMap<string, ResolvedSkill>>;

type Load = (skill: ResolvedSkill) => readonly SkillFile[];

const refused = (at: string, problem: string) =>
  new SkillRefusedError([{ at, problem }]);

const isMissing = (e: unknown) =>
  (e as NodeJS.ErrnoException).code === "ENOENT";

const leaves = (path: string) =>
  path.includes("\0") ||
  path.split("/").some((part) => part === "" || part === "." || part === "..");

/** Refuses what would leave the root before anything is read or written. */
function wantedBy(set: SkillSet): Wanted {
  if (!SET.test(set.setHash)) throw refused(set.setHash, "It is no set hash.");
  const folders = new Map<string, Map<string, ResolvedSkill>>();
  for (const { folder, skill } of set.items) {
    if (folder.includes("/") || leaves(folder)) {
      throw refused(folder, "It is no name of a plugin folder.");
    }
    if (!isSkillName(skill.name)) {
      throw refused(skill.name, "It is no skill name.");
    }
    const skills = folders.get(folder) ?? new Map<string, ResolvedSkill>();
    const there = skills.get(skill.name);
    if (there && there.contentHash !== skill.contentHash) {
      throw refused(
        `${folder}/${skill.name}`,
        "Two different skills would share one folder.",
      );
    }
    folders.set(folder, skills.set(skill.name, skill));
  }
  return folders;
}

/** Whether `folder` is a folder itself, no link, holding exactly `names`. */
async function holdsOnly(
  folder: string,
  names: Iterable<string>,
): Promise<boolean> {
  if (!(await lstat(folder)).isDirectory()) return false;
  const there = (await readdir(folder)).sort();
  const wanted = [...names].sort();
  return (
    there.length === wanted.length &&
    there.every((name, i) => name === wanted[i])
  );
}

/**
 * The files below `folder`, or null for what was never written there: a link,
 * another kind of entry, or an empty folder below a skill's.
 */
async function filesIn(
  folder: string,
  prefix: string,
): Promise<SkillFile[] | null> {
  if (!(await lstat(folder)).isDirectory()) return null;
  const names = await readdir(folder);
  if (prefix !== "" && names.length === 0) return null;
  const files: SkillFile[] = [];
  // One at a time, so that a set never has many files open.
  for (const name of names) {
    const full = join(folder, name);
    const stats = await lstat(full);
    if (stats.isDirectory()) {
      const below = await filesIn(full, `${prefix}${name}/`);
      if (!below) return null;
      files.push(...below);
    } else {
      if (!stats.isFile()) return null;
      const flag = constants.O_RDONLY | constants.O_NOFOLLOW;
      const text = decoder.decode(await readFile(full, { flag }));
      files.push({ path: prefix + name, text });
    }
  }
  return files;
}

/** Sets the folder's time, which the sweep reads; false when there is none. */
async function touch(path: string): Promise<boolean> {
  const now = new Date();
  try {
    await lutimes(path, now, now);
    return true;
  } catch (e) {
    if (isMissing(e)) return false;
    throw e;
  }
}

/** Whether the folder has the layout of a set, so that it may be deleted. */
async function looksLikeSet(path: string): Promise<boolean> {
  for (const folder of await readdir(path, { withFileTypes: true })) {
    if (!folder.isDirectory()) return false;
    const below = await readdir(join(path, folder.name), {
      withFileTypes: true,
    });
    const [skills] = below;
    if (below.length !== 1 || skills?.name !== "skills") return false;
    if (!skills.isDirectory()) return false;
  }
  return true;
}

export class FsSkillCacheGateway implements SkillCacheGateway {
  private readonly root: string;
  /** One run per set in this process. */
  private readonly pending = new Map<string, Promise<readonly string[]>>();

  constructor(
    root: string,
    private readonly content: SkillContentGateway,
    private readonly warn: (message: string) => void = console.warn,
  ) {
    this.root = resolve(root);
  }

  async ensure(set: SkillSet, load: Load): Promise<readonly string[]> {
    const wanted = wantedBy(set);
    let run = this.pending.get(set.setHash);
    if (!run) {
      run = this.fill(set, wanted, load).finally(() =>
        this.pending.delete(set.setHash),
      );
      this.pending.set(set.setHash, run);
    }
    return run;
  }

  async sweep(keep: ReadonlySet<string>, olderThanMs: number): Promise<number> {
    const entries = await readdir(this.root, { withFileTypes: true }).catch(
      (e: unknown) => {
        if (isMissing(e)) return [];
        throw e;
      },
    );
    const now = Date.now();
    let deleted = 0;
    for (const entry of entries) {
      // A link is no directory here, so it is neither followed nor deleted.
      if (!entry.isDirectory()) continue;
      const temporary = TEMPORARY.test(entry.name);
      const unkept = SET.test(entry.name) && !keep.has(entry.name);
      if (!temporary && !unkept) continue;
      const path = join(this.root, entry.name);
      try {
        const age = now - (await lstat(path)).mtimeMs;
        if (temporary) {
          if (age > DAY_MS) await this.remove(path);
        } else if (age > olderThanMs && (await looksLikeSet(path))) {
          // Renamed away first: no half-deleted set is left at its path.
          const aside = this.beside(entry.name);
          await rename(path, aside);
          await this.remove(aside);
          deleted += 1;
        }
      } catch (e) {
        if (!isMissing(e)) {
          this.warn(`skill cache: not swept: ${(e as Error).message}`);
        }
      }
    }
    return deleted;
  }

  private async fill(
    set: SkillSet,
    wanted: Wanted,
    load: Load,
  ): Promise<readonly string[]> {
    const target = join(this.root, set.setHash);
    // Touched before it is checked, so that a sweep leaves it alone.
    const there = await touch(target);
    if (!(await this.isWhole(target, wanted))) {
      if (there) {
        this.warn(
          `skill cache: ${target} is not as it was written; writing it again`,
        );
      }
      await this.publish(set.setHash, wanted, load);
      await touch(target);
    }
    return pluginFoldersOf(set.items).map((folder) => join(target, folder));
  }

  /** Whether the set's folder holds its files and nothing else. */
  private async isWhole(target: string, wanted: Wanted): Promise<boolean> {
    try {
      if (!(await holdsOnly(target, wanted.keys()))) return false;
      for (const [folder, skills] of wanted) {
        const below = join(target, folder, "skills");
        if (!(await holdsOnly(join(target, folder), ["skills"]))) return false;
        if (!(await holdsOnly(below, skills.keys()))) return false;
        for (const [name, skill] of skills) {
          const files = await filesIn(join(below, name), "");
          if (!files) return false;
          const { contentHash } = this.content.read(files);
          if (contentHash !== skill.contentHash) return false;
        }
      }
      return true;
    } catch {
      // Gone, unreadable or not UTF-8: it is written again.
      return false;
    }
  }

  /** A new name for a temporary folder beside the set. */
  private beside(setHash: string): string {
    return join(this.root, `.${setHash}-${randomUUID()}`);
  }

  /** What cannot be deleted now is left for the sweep. */
  private async remove(path: string): Promise<void> {
    await rm(path, { recursive: true, force: true }).catch((e: unknown) =>
      this.warn(`skill cache: not deleted: ${(e as Error).message}`),
    );
  }

  /** Writes the set into a temporary folder and renames that to its place. */
  private async publish(
    setHash: string,
    wanted: Wanted,
    load: Load,
  ): Promise<void> {
    const target = join(this.root, setHash);
    const temporary = this.beside(setHash);
    const old: string[] = [];
    await mkdir(this.root, { recursive: true });
    try {
      await mkdir(temporary);
      await this.write(temporary, wanted, load);
      for (let attempt = 1; ; attempt += 1) {
        // Another process may have written it meanwhile: then that one is used.
        if (await this.isWhole(target, wanted)) return;
        const aside = this.beside(setHash);
        try {
          await rename(target, aside);
          old.push(aside);
        } catch (e) {
          if (!isMissing(e)) throw e;
        }
        try {
          await rename(temporary, target);
          return;
        } catch (e) {
          if (attempt === ATTEMPTS) throw e;
        }
      }
    } finally {
      for (const path of [temporary, ...old]) await this.remove(path);
    }
  }

  private async write(into: string, wanted: Wanted, load: Load): Promise<void> {
    for (const [folder, skills] of wanted) {
      for (const [name, skill] of skills) {
        const files = load(skill);
        const out = files.find(({ path }) => leaves(path));
        if (out) {
          throw refused(out.path, "The path would leave the skill's folder.");
        }
        if (this.content.read(files).contentHash !== skill.contentHash) {
          throw new Error(
            `The files given for the skill ${name} do not have its content hash.`,
          );
        }
        for (const { path, text } of files) {
          const full = join(into, folder, "skills", name, path);
          await mkdir(dirname(full), { recursive: true });
          await writeFile(full, text, { flag: "wx" });
          // After writing, as the process's umask narrows a mode given there.
          await chmod(full, 0o444);
        }
      }
    }
  }
}

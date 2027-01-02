// A skill's folder on disk. No link is followed, and a text is only what decodes
// as UTF-8, so what is written back is byte for byte what was read.
import {
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  renameSync,
  rmSync,
  type Stats,
  writeFileSync,
} from "node:fs";
import { basename, dirname, join, resolve } from "node:path";
import { SkillRefusedError } from "../../../domain/errors/skill-refused.error.ts";
import type { SkillFile } from "../../../domain/model/skill-version.ts";
import type {
  SkillFolder,
  SkillFolderGateway,
  SkillFolderProblem,
} from "../../../ports/out/skill-folder.gateway.ts";

// Far beyond what a skill may be (80 files, 1 MB), so that the checks still name
// what is over a limit, and a folder that is no skill is not read to its end.
const MAX_ENTRIES = 400;
const MAX_BYTES = 4 * 1024 * 1024;

/** Code unit order. */
const inOrder = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

// A BOM stays in the text: it is part of the file.
const decoder = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });

class TooLarge extends Error {}

type Walk = {
  readonly files: SkillFile[];
  readonly problems: SkillFolderProblem[];
  entries: number;
  bytes: number;
};

function readEntry(full: string, at: string, walk: Walk): void {
  const add = (problem: string) => walk.problems.push({ at, problem });
  try {
    const stats = lstatSync(full);
    if (stats.isSymbolicLink()) add("It is a link, which is not followed.");
    else if (stats.isDirectory()) readBelow(full, `${at}/`, walk);
    else if (!stats.isFile()) add("It is no file and no folder.");
    else {
      walk.bytes += stats.size;
      if (walk.bytes > MAX_BYTES) throw new TooLarge("over 4 MB");
      const bytes = readFileSync(full);
      try {
        walk.files.push({ path: at, text: decoder.decode(bytes) });
      } catch {
        add("It is not valid UTF-8.");
      }
    }
  } catch (e) {
    if (e instanceof TooLarge) throw e;
    add(`It cannot be read: ${(e as Error).message}`);
  }
}

/** `prefix` is the folder's path below the one asked for: "" or "a/b/". */
function readBelow(folder: string, prefix: string, walk: Walk): void {
  const names = readdirSync(folder).sort(inOrder);
  walk.entries += names.length;
  if (walk.entries > MAX_ENTRIES) {
    throw new TooLarge(`over ${MAX_ENTRIES} files and folders`);
  }
  for (const name of names) {
    readEntry(join(folder, name), prefix + name, walk);
  }
}

/** What is at `path` itself, a link not followed; undefined for nothing. */
const statsOf = (path: string): Stats | undefined =>
  lstatSync(path, { throwIfNoEntry: false });

/** Why `path` is not a folder to read or to replace, or null. */
function noFolder(stats: Stats): string | null {
  if (stats.isSymbolicLink()) return "It is a link, which is not followed.";
  return stats.isDirectory() ? null : "It is not a folder.";
}

const leaves = (path: string) =>
  path.includes("\0") ||
  path.split("/").some((part) => part === "" || part === "." || part === "..");

const same = (a: readonly SkillFile[], b: readonly SkillFile[]) => {
  const texts = new Map(a.map(({ path, text }) => [path, text]));
  return a.length === b.length && b.every((f) => texts.get(f.path) === f.text);
};

const refused = (at: string, problem: string) =>
  new SkillRefusedError([{ at, problem }]);

/**
 * Builds the folder beside `target` and renames it there. The temporary folder
 * stays only when it holds the one copy of the old folder, which the error names.
 */
function replace(target: string, files: readonly SkillFile[]): void {
  mkdirSync(dirname(target), { recursive: true });
  const temporary = mkdtempSync(join(dirname(target), `.${basename(target)}-`));
  let keep = false;
  try {
    // Not `temporary` itself, which only its owner may open.
    const next = join(temporary, "next");
    mkdirSync(next);
    for (const { path, text } of files) {
      mkdirSync(dirname(join(next, path)), { recursive: true });
      writeFileSync(join(next, path), text, { flag: "wx" });
    }
    const old = join(temporary, "old");
    const existed = statsOf(target) !== undefined;
    if (existed) renameSync(target, old);
    try {
      renameSync(next, target);
    } catch (e) {
      if (existed) {
        try {
          renameSync(old, target);
        } catch {
          keep = true;
          throw new Error(
            `${(e as Error).message}. The old folder could not be put back; it is kept at ${old}`,
            { cause: e },
          );
        }
      }
      throw e;
    }
  } finally {
    if (!keep) rmSync(temporary, { recursive: true, force: true });
  }
}

export class FsSkillFolderGateway implements SkillFolderGateway {
  read(dir: string): SkillFolder {
    // Without a trailing slash, which would follow a link.
    const folder = resolve(dir);
    const walk: Walk = { files: [], problems: [], entries: 0, bytes: 0 };
    try {
      const stats = lstatSync(folder);
      const wrong = noFolder(stats);
      if (wrong) walk.problems.push({ at: ".", problem: wrong });
      else readBelow(folder, "", walk);
    } catch (e) {
      const problem =
        e instanceof TooLarge
          ? `The folder is ${e.message}: too large for a skill.`
          : `It cannot be read: ${(e as Error).message}`;
      return { files: [], problems: [{ at: ".", problem }] };
    }
    walk.files.sort((a, b) => inOrder(a.path, b.path));
    return { files: walk.files, problems: walk.problems };
  }

  write(dir: string, files: readonly SkillFile[], force: boolean): void {
    const out = files.find(({ path }) => leaves(path));
    if (out) {
      throw refused(out.path, "The path would leave the skill's folder.");
    }
    const target = resolve(dir);
    const stats = statsOf(target);
    if (stats) {
      // Not even forced: what a link names is not this skill's to replace.
      const wrong = noFolder(stats);
      if (wrong) throw refused(dir, wrong);
      const there = this.read(target);
      const whole = there.problems.length === 0;
      if (whole && same(there.files, files)) return;
      const empty = whole && there.files.length === 0;
      if (!empty && !force) {
        throw refused(
          dir,
          "The folder holds other files; force the write to replace it.",
        );
      }
    }
    replace(target, files);
  }
}

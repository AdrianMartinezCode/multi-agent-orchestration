// The path a tool's argument opens (ADR 0195). Every path fact the gate builds
// from a tool call goes through here.
import { lstatSync, readlinkSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, isAbsolute, join, resolve } from "node:path";

export interface ToolPath {
  /** As the tool reads it: home expanded, `.` and `..` dropped. */
  path: string;
  /** The same with every symlink followed: where the disk goes. */
  real: string;
}

/** Errors that only say there is nothing there yet. */
const ABSENT = new Set(["ENOENT", "ENOTDIR", "ENAMETOOLONG"]);

/**
 * The absolute `path` with its symlinks followed, dangling ones too, and `..`
 * taken after the link before it, as the disk does. Undefined if not certain.
 */
export function onDisk(path: string, hops = 0): string | undefined {
  let at = "/";
  for (const part of path.split("/")) {
    if (part === "" || part === ".") continue;
    if (part === "..") {
      at = dirname(at);
      continue;
    }
    const next = join(at, part);
    let link: string | undefined;
    try {
      if (lstatSync(next).isSymbolicLink()) link = readlinkSync(next);
    } catch (error) {
      if (!ABSENT.has((error as NodeJS.ErrnoException).code ?? "")) {
        return undefined;
      }
    }
    if (link === undefined) {
      at = next;
      continue;
    }
    if (hops >= 40) return undefined;
    const target = onDisk(isAbsolute(link) ? link : `${at}/${link}`, hops + 1);
    if (target === undefined) return undefined;
    at = target;
  }
  return at;
}

const DOT_DOT = /(^|\/)\.\.(\/|$)/;

/**
 * What the path argument `arg` of a tool opens from `workdir`; undefined when
 * that is not certain: an empty path, another user's `~name`, or a `..` that
 * means one folder as text and another on disk.
 */
export function toolPath(
  arg: string,
  workdir: string | undefined,
): ToolPath | undefined {
  let text = arg.trim();
  if (text === "" || text.includes("\0")) return undefined;
  if (text === "~" || text.startsWith("~/")) {
    text = `${homedir()}${text.slice(1)}`;
  } else if (text.startsWith("~")) return undefined;
  if (!isAbsolute(text) && !workdir) {
    return DOT_DOT.test(text) ? undefined : { path: text, real: text };
  }
  const written = isAbsolute(text)
    ? text
    : `${resolve(workdir ?? "/")}/${text}`;
  const path = resolve(written);
  const real = onDisk(path);
  if (real === undefined) return undefined;
  if (DOT_DOT.test(written) && onDisk(written) !== real) return undefined;
  return { path, real };
}

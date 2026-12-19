// The commits that touched a folder, from `git log` (ADR 0162 §2).
import { execFileSync } from "node:child_process";
import type { VersionSource } from "../ports/versions.ts";

/** Field separator in the log format; commit subjects never hold it. */
const SEP = "\x1f";

export class GitVersions implements VersionSource {
  commits(dir: string, since?: string) {
    let out: string;
    try {
      out = execFileSync(
        "git",
        [
          "-C",
          dir,
          "log",
          `--format=%H%x1f%cI%x1f%s`,
          ...(since ? [`--since=${since}`] : []),
          "--",
          ".",
        ],
        { encoding: "utf8", stdio: "pipe" },
      );
    } catch {
      return [];
    }
    return out
      .split("\n")
      .filter((line) => line !== "")
      .map((line) => {
        const [sha = "", date = "", ...subject] = line.split(SEP);
        return { sha, date, subject: subject.join(SEP) };
      });
  }
}

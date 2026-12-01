import { execFileSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

/** A git repo at `path` with one commit (`a.txt` = "hello"). */
export function gitRepo(path: string): string {
  mkdirSync(path, { recursive: true });
  const git = (...args: string[]) =>
    execFileSync("git", args, { cwd: path, stdio: "pipe" });
  git("init", "-q");
  writeFileSync(join(path, "a.txt"), "hello\n");
  git("add", ".");
  git("-c", "user.email=t@t", "-c", "user.name=t", "commit", "-qm", "init");
  return path;
}

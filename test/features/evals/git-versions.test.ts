// The versions of a target (ADR 0162 §2): the commits that touched its folder,
// read from a temp git repo.
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { GitVersions } from "../../../src/features/evals/adapters/git-versions.ts";

let root: string;
beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "evals-versions-"));
});
afterEach(() => rmSync(root, { recursive: true, force: true }));

function commit(file: string, text: string, subject: string, date: string) {
  mkdirSync(join(root, file, ".."), { recursive: true });
  writeFileSync(join(root, file), text);
  const run = (...args: string[]) =>
    execFileSync("git", args, {
      cwd: root,
      stdio: "pipe",
      env: {
        ...process.env,
        GIT_AUTHOR_DATE: date,
        GIT_COMMITTER_DATE: date,
      },
    });
  run("add", ".");
  run("-c", "user.email=t@t", "-c", "user.name=t", "commit", "-qm", subject);
}

function repo() {
  execFileSync("git", ["init", "-q"], { cwd: root, stdio: "pipe" });
  commit("agents/x/agent.md", "one\n", "first on x", "2026-01-01T10:00:00Z");
  commit("other/file.md", "two\n", "only other", "2026-01-10T10:00:00Z");
  commit("agents/x/agent.md", "three\n", "second on x", "2026-02-01T10:00:00Z");
  return join(root, "agents", "x");
}

describe("GitVersions", () => {
  it("lists the commits that touched the folder, newest first", () => {
    const dir = repo();
    const marks = new GitVersions().commits(dir);
    expect(marks.map((m) => m.subject)).toEqual(["second on x", "first on x"]);
    for (const m of marks) {
      expect(m.sha).toMatch(/^[0-9a-f]{40}$/);
      expect(Number.isNaN(Date.parse(m.date))).toBe(false);
    }
    expect(marks[0]?.date).toBe("2026-02-01T10:00:00+00:00");
  });

  it("keeps only the commits since a date", () => {
    const dir = repo();
    const marks = new GitVersions().commits(dir, "2026-01-15T00:00:00Z");
    expect(marks.map((m) => m.subject)).toEqual(["second on x"]);
  });

  it("gives nothing for a folder outside any repo, without throwing", () => {
    expect(new GitVersions().commits(root)).toEqual([]);
  });

  it("gives nothing for a folder that does not exist", () => {
    expect(new GitVersions().commits(join(root, "missing"))).toEqual([]);
  });
});

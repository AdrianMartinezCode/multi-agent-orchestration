// The versions of a target (ADR 0162 §2): the commits that touched its folder,
// read from a temp git repo.
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  GitVersions,
  gitVersionsFor,
} from "../../../src/features/evals/adapters/git-versions.ts";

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

describe("gitVersionsFor", () => {
  const SINCE = "2026-01-15T00:00:00Z";

  function dirs(): string[] {
    const x = repo();
    commit("agents/y/agent.md", "y\n", "only on y", "2026-03-01T10:00:00Z");
    return [x, join(root, "agents", "y"), join(root, "missing")];
  }

  it.each([
    ["without a since", undefined],
    ["with a since", SINCE],
  ])(
    "gives the commits of each folder as GitVersions does, %s",
    async (_, since) => {
      const all = dirs();
      const sync = new GitVersions();
      const prefetched = await gitVersionsFor(all, since);
      for (const dir of all) {
        expect(prefetched.commits(dir, since)).toEqual(
          sync.commits(dir, since),
        );
      }
      // The fixture has history for the first two and none for the missing one.
      expect(
        prefetched.commits(all[0] as string, since).length,
      ).toBeGreaterThan(0);
      expect(prefetched.commits(all[1] as string, since)).toHaveLength(1);
      expect(prefetched.commits(all[2] as string, since)).toEqual([]);
    },
  );

  it("falls back to reading git for a since it did not prefetch", async () => {
    const all = dirs();
    const prefetched = await gitVersionsFor(all, undefined);
    expect(prefetched.commits(all[0] as string, SINCE)).toEqual(
      new GitVersions().commits(all[0] as string, SINCE),
    );
    expect(
      prefetched.commits(all[0] as string, SINCE).map((m) => m.subject),
    ).toEqual(["second on x"]);
  });

  it("falls back to reading git for a folder it did not prefetch", async () => {
    const all = dirs();
    const prefetched = await gitVersionsFor([all[0] as string], SINCE);
    expect(prefetched.commits(all[1] as string, SINCE)).toEqual(
      new GitVersions().commits(all[1] as string, SINCE),
    );
    expect(prefetched.commits(all[1] as string, SINCE)).toHaveLength(1);
  });
});

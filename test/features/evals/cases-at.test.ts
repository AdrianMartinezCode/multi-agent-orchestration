// run_eval's `ref` (ADR 0168 §2): the target's case files read from a git ref of
// the server repository with `git show`, not from the checkout. Real git in a temp folder.
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { loadCasesAt } from "../../../src/features/evals/adapters/cases-at.ts";

let repo: string;

const sh = (...args: string[]) =>
  execFileSync("git", args, { cwd: repo, encoding: "utf8" }).trim();

function put(file: string, text: string) {
  mkdirSync(join(repo, file, ".."), { recursive: true });
  writeFileSync(join(repo, file), text);
}

function commit(message: string) {
  sh("add", "-A");
  sh(
    "-c",
    "user.name=t",
    "-c",
    "user.email=t@localhost",
    "commit",
    "-m",
    message,
  );
  return sh("rev-parse", "HEAD");
}

const CASE = (input: string, suite = "regression") =>
  `---\nsuite: ${suite}\ntrials: 2\nworkspace: fixture:small-ts\nchecks:\n  - dim: success\n    state: completed\n---\n${input}\n`;

let mainSha: string;
let branchSha: string;

beforeEach(() => {
  repo = mkdtempSync(join(tmpdir(), "evals-ref-"));
  sh("init", "-b", "main");
  put("agents/builder/evals/regression/old.md", CASE("Old case."));
  put("teams/dev/evals/regression/team-case.md", CASE("Team case."));
  mainSha = commit("main");
  sh("switch", "-c", "designer");
  put("agents/builder/evals/regression/new.md", CASE("New case on a branch."));
  put(
    "agents/builder/evals/capability/cap.md",
    CASE("A capability case.", "capability"),
  );
  put(
    "agents/builder/evals/evals-holdout/secret.md",
    CASE("Never from a ref."),
  );
  put("agents/builder/evals/regression/broken.md", "no frontmatter at all");
  branchSha = commit("designer");
  sh("switch", "main");
});
afterEach(() => rmSync(repo, { recursive: true, force: true }));

describe("loadCasesAt", () => {
  it("reads a target's cases from a branch the checkout does not have", () => {
    const out = loadCasesAt(repo, "designer", "builder");
    if ("error" in out) throw new Error(out.error);
    expect(out.cases.map((c) => c.id).sort()).toEqual(["cap", "new", "old"]);
    expect(out.cases.find((c) => c.id === "new")).toMatchObject({
      target: "builder",
      suite: "regression",
      heldout: false,
      input: "New case on a branch.",
    });
    expect(out.cases.find((c) => c.id === "new")?.file).toBe(
      join(repo, "agents/builder/evals/regression/new.md"),
    );
  });

  it("gives the commit and tree the cases came from", () => {
    const out = loadCasesAt(repo, "designer", "builder");
    if ("error" in out) throw new Error(out.error);
    expect(out.sha).toBe(branchSha);
    expect(out.tree).toBe(sh("rev-parse", `${branchSha}^{tree}`));
    const main = loadCasesAt(repo, "main", "builder");
    if ("error" in main) throw new Error(main.error);
    expect(main.sha).toBe(mainSha);
    expect(main.cases.map((c) => c.id)).toEqual(["old"]);
  });

  it("takes a full sha or a short one as a ref", () => {
    for (const ref of [branchSha, branchSha.slice(0, 8)]) {
      const out = loadCasesAt(repo, ref, "builder");
      if ("error" in out) throw new Error(out.error);
      expect(out.sha).toBe(branchSha);
    }
  });

  it("reads a team's cases from teams/<id>", () => {
    const out = loadCasesAt(repo, "main", "team:dev");
    if ("error" in out) throw new Error(out.error);
    expect(out.cases.map((c) => [c.target, c.id])).toEqual([
      ["team:dev", "team-case"],
    ]);
  });

  it("never reads a held-out folder, and says so for it and for a broken file", () => {
    const out = loadCasesAt(repo, "designer", "builder");
    if ("error" in out) throw new Error(out.error);
    expect(out.cases.some((c) => c.id === "secret")).toBe(false);
    expect(out.errors.map((e) => e.file).join("\n")).toContain("broken.md");
    expect(out.errors.map((e) => e.message).join("\n")).toMatch(/held-out/);
  });

  it("leaves the checkout alone", () => {
    loadCasesAt(repo, "designer", "builder");
    expect(sh("branch", "--show-current")).toBe("main");
    expect(sh("status", "--porcelain")).toBe("");
  });

  it("answers an error for a ref that is not there", () => {
    expect(loadCasesAt(repo, "nope", "builder")).toEqual({
      error: "no commit 'nope' in the server repository",
    });
  });

  it("refuses a ref that could be read as an option or a range", () => {
    for (const ref of ["--output=/tmp/x", "-h", "main..designer", "a b", ""]) {
      expect(loadCasesAt(repo, ref, "builder")).toMatchObject({
        error: expect.stringContaining("ref"),
      });
    }
  });

  it("refuses a target that is not a core agent or team id", () => {
    for (const target of ["../x", "audio.mixer", "team:../x", ""]) {
      expect(loadCasesAt(repo, "main", target)).toMatchObject({
        error: expect.any(String),
      });
    }
  });

  it("finds no cases for a target that has none at the ref", () => {
    const out = loadCasesAt(repo, "main", "reviewer");
    if ("error" in out) throw new Error(out.error);
    expect(out.cases).toEqual([]);
  });
});

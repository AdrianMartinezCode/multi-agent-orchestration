// run_eval's `ref` (ADR 0168 §2): the target's case files read from a git ref of
// the server repository with `git show`, not from the checkout. Real git in a temp folder.
import { execFileSync } from "node:child_process";
import {
  chmodSync,
  mkdirSync,
  mkdtempSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  fileErrorAt,
  loadCasesAt,
} from "../../../src/features/evals/adapters/out/git/cases-at.ts";
import { branchChanges } from "../../../src/features/evals/adapters/out/git/eval-git.ts";

let repo: string;

const sh = (...args: string[]) =>
  execFileSync("git", args, { cwd: repo, encoding: "utf8" }).trim();

function put(file: string, text: string) {
  mkdirSync(join(repo, file, ".."), { recursive: true });
  writeFileSync(join(repo, file), text);
}

function commit(message: string) {
  sh("add", "-A");
  return commitIndex(message);
}

/** Commits what is staged, without reading the working tree again. */
function commitIndex(message: string) {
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

describe("fileErrorAt", () => {
  const rubric = (sections: string[]) =>
    `---\nname: r\ndescription: A rubric.\n---\n${sections.join("\n")}\n`;
  const SECTIONS = [
    "## Pass",
    "## Fail",
    "## Not a failure",
    "## Examples",
    "## Output",
  ];

  it("is null for a good case file and a good rubric", () => {
    put("evals/rubrics/r.md", rubric(SECTIONS));
    const sha = commit("rubric");
    for (const path of [
      "agents/builder/evals/regression/old.md",
      "teams/dev/evals/regression/team-case.md",
      "evals/rubrics/r.md",
    ]) {
      expect(fileErrorAt(repo, sha, path)).toBeNull();
    }
  });

  it("names a bad case file of an agent or a team", () => {
    const paths = [
      "agents/builder/evals/regression/bad.md",
      "teams/dev/evals/regression/bad.md",
    ];
    for (const path of paths) put(path, "no frontmatter at all");
    const sha = commit("bad cases");
    for (const path of paths) {
      expect(fileErrorAt(repo, sha, path)).toContain(path);
    }
  });

  it("names a rubric that does not parse and the section it lacks", () => {
    put(
      "evals/rubrics/r.md",
      rubric(SECTIONS.filter((s) => s !== "## Examples")),
    );
    const out = fileErrorAt(repo, commit("rubric"), "evals/rubrics/r.md");
    expect(out).toContain("evals/rubrics/r.md");
    expect(out).toContain("## Examples");
  });

  it("is null for a fixture, a file that is not .md and a deeper path", () => {
    const paths = [
      "evals/fixtures/small-ts/README.md",
      "agents/builder/evals/regression/notes.txt",
      "agents/builder/evals/regression/deeper/x.md",
      "evals/rubrics/deeper/x.md",
    ];
    for (const path of paths) put(path, "neither a case nor a rubric");
    const sha = commit("others");
    for (const path of paths) expect(fileErrorAt(repo, sha, path)).toBeNull();
  });

  it("reads the file at the commit, not in the working tree", () => {
    const path = "agents/builder/evals/regression/old.md";
    put(path, "no frontmatter at all");
    expect(fileErrorAt(repo, mainSha, path)).toBeNull();
    const sha = commit("break it");
    put(path, CASE("Mended, not committed."));
    expect(fileErrorAt(repo, sha, path)).toContain(path);
  });
});

describe("a repo whose definitions moved under agentbus/", () => {
  let movedSha: string;
  let dir: string;

  beforeEach(() => {
    dir = join(repo, "agentbus");
    mkdirSync(dir);
    sh("mv", "agents", "agentbus/agents");
    sh("mv", "teams", "agentbus/teams");
    put("agentbus/agents/builder/evals/regression/new.md", CASE("New case."));
    movedSha = commit("move under agentbus");
  });

  const casesAt = (ref: string, target: string) => {
    const out = loadCasesAt(dir, ref, target);
    if ("error" in out) throw new Error(out.error);
    return out.cases.map((c) => [c.id, c.file]);
  };

  it("reads an agent's cases at a commit from before the move from the root", () => {
    expect(casesAt(mainSha, "builder")).toEqual([
      ["old", join(repo, "agents/builder/evals/regression/old.md")],
    ]);
  });

  it("reads a team's cases at a commit from before the move from the root", () => {
    expect(casesAt(mainSha, "team:dev")).toEqual([
      ["team-case", join(repo, "teams/dev/evals/regression/team-case.md")],
    ]);
  });

  it("reads the cases at a commit from after the move from agentbus/", () => {
    expect(casesAt(movedSha, "builder")).toEqual(
      ["new", "old"].map((id) => [
        id,
        join(repo, `agentbus/agents/builder/evals/regression/${id}.md`),
      ]),
    );
  });

  it.each([
    "agentbus/agents/builder/evals/regression/bad.md",
    "agentbus/teams/dev/evals/regression/bad.md",
    "agentbus/evals/rubrics/r.md",
  ])("names a file under agentbus/ that does not parse: %s", (path) => {
    put(path, "no frontmatter at all");
    const sha = commit("bad file");
    expect(fileErrorAt(dir, sha, path)).toContain(path);
  });
});

describe("branchChanges", () => {
  const OLD = "agents/builder/evals/regression/old.md";

  beforeEach(() => {
    sh("update-ref", "refs/remotes/origin/main", mainSha);
  });

  const changesOf = (dir: string, branch: string) => {
    const out = branchChanges(dir, branch);
    if ("error" in out) throw new Error(out.error);
    return {
      commit: out.commit,
      changes: [...out.changes].sort((a, b) => a.path.localeCompare(b.path)),
    };
  };

  it("returns the full sha and both paths of a rename, with their modes", () => {
    const moved = "agents/builder/evals/regression/renamed.md";
    sh("switch", "-c", "renamer");
    sh("mv", OLD, moved);
    chmodSync(join(repo, moved), 0o755);
    const sha = commit("rename");
    sh("switch", "main");

    expect(changesOf(repo, "renamer")).toEqual({
      commit: sha,
      changes: [
        { path: OLD, oldMode: "100644", newMode: "000000" },
        { path: moved, oldMode: "000000", newMode: "100755" },
      ],
    });
  });

  it("leaves out main's own files after main and origin/main moved on past the fork", () => {
    put("agents/builder/evals/regression/mains-own.md", CASE("Main's own."));
    sh("update-ref", "refs/remotes/origin/main", commit("main moves on"));

    const out = changesOf(repo, "designer");
    expect(out.commit).toBe(branchSha);
    expect(out.changes.map((c) => c.path)).toEqual([
      "agents/builder/evals/capability/cap.md",
      "agents/builder/evals/evals-holdout/secret.md",
      "agents/builder/evals/regression/broken.md",
      "agents/builder/evals/regression/new.md",
    ]);
  });

  it("is an error for a branch that is not there", () => {
    expect(branchChanges(repo, "nope")).toEqual({
      error: expect.any(String),
    });
  });

  it("is an error when there is no origin/main", () => {
    sh("update-ref", "-d", "refs/remotes/origin/main");
    expect(branchChanges(repo, "designer")).toEqual({
      error: expect.any(String),
    });
  });

  it("is an error for a name that is not exactly a branch", () => {
    for (const name of ["designer~1", branchSha]) {
      expect(branchChanges(repo, name)).toEqual({ error: expect.any(String) });
    }
  });

  it("lists an added gitlink even when the repo config ignores submodules", () => {
    sh("switch", "-c", "linker");
    sh("update-index", "--add", "--cacheinfo", `160000,${mainSha},vendor/lib`);
    const sha = commitIndex("gitlink");
    sh("switch", "main");
    sh("config", "diff.ignoreSubmodules", "all");

    expect(changesOf(repo, "linker")).toEqual({
      commit: sha,
      changes: [{ path: "vendor/lib", oldMode: "000000", newMode: "160000" }],
    });
  });

  it("lists repo-root paths, also outside dir, when the repo config has diff.relative", () => {
    sh("switch", "-c", "wide");
    put("README.md", "outside agents/");
    put("agents/builder/notes.md", "inside agents/");
    commit("wide");
    sh("switch", "main");
    sh("config", "diff.relative", "true");

    const out = changesOf(join(repo, "agents"), "wide");
    expect(out.changes.map((c) => c.path)).toEqual([
      "agents/builder/notes.md",
      "README.md",
    ]);
  });
});

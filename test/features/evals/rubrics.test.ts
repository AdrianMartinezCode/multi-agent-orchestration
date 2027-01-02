// Judge rubrics: `evals/rubrics/<name>.md`, and the profiles that name them.
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { splitFrontmatter } from "../../../src/adapters/out/definitions/frontmatter.ts";
import { AgentConfigError } from "../../../src/core/shared/agent-config.error.ts";
import { loadProfiles } from "../../../src/features/evals/adapters/out/fs/profiles.ts";
import { loadRubrics } from "../../../src/features/evals/adapters/out/fs/rubrics.ts";
import { blobSha } from "../../../src/features/evals/domain/model/judge.ts";
import { parseRubric } from "../../../src/features/evals/domain/model/rubric.ts";
import { DEFINITIONS } from "../../definitions.ts";

const ROOT = DEFINITIONS;

const SECTIONS = [
  "## Pass",
  "## Fail",
  "## Not a failure",
  "## Examples",
  "## Output",
];

/** A rubric file text with the given sections, name and extra frontmatter. */
function rubricText(
  name: string,
  sections: string[] = SECTIONS,
  extra = "",
): string {
  const body = sections.map((s) => `${s}\n\nSomething about it.\n`).join("\n");
  return `---\nname: ${name}\ndescription: One line.\n${extra}---\n${body}`;
}

/** What `parseRubric` takes: the file, its text and the split frontmatter. */
function parse(file: string, text: string) {
  return parseRubric(file, text, splitFrontmatter(text, file));
}

/** The error `fn` throws, which must be an `AgentConfigError`. */
function failure(fn: () => unknown): AgentConfigError {
  try {
    fn();
  } catch (err) {
    expect(err).toBeInstanceOf(AgentConfigError);
    return err as AgentConfigError;
  }
  throw new Error("expected an AgentConfigError");
}

describe("the rubrics of this repo", () => {
  const NAMES = [
    "covers-request",
    "sourced-claims",
    "delegated-right",
    "overall",
    "red-before-code",
  ];
  const { rubrics, errors } = loadRubrics(ROOT);
  const LOADED = [...rubrics.keys()].sort();

  it("loads every rubric with no error", () => {
    expect(errors).toEqual([]);
    expect(LOADED).toEqual(expect.arrayContaining(NAMES));
  });

  it.each(LOADED)("has a name, description, sha and sections in %s", (name) => {
    const file = join(ROOT, "evals", "rubrics", `${name}.md`);
    const rubric = rubrics.get(name);
    expect(rubric?.name).toBe(name);
    expect(rubric?.description.length).toBeGreaterThan(0);
    expect(rubric?.sha).toBe(blobSha(readFileSync(file, "utf8")));
    expect(rubric?.text).toBe(readFileSync(file, "utf8"));
    for (const section of SECTIONS) {
      expect(rubric?.text, section).toContain(section);
    }
  });

  it.each(LOADED)("tells the judge how to answer in %s", (name) => {
    const text = rubrics.get(name)?.text ?? "";
    const output = text.slice(text.indexOf("## Output"));
    expect(output).toContain('"verdict": "pass|fail|unknown"');
    expect(output).toContain("reasoning");
  });
});

describe("parseRubric", () => {
  const FILE = "/p/evals/rubrics/overall.md";

  it("returns the name, description, full text and blob sha", () => {
    const text = rubricText("overall");
    expect(parse(FILE, text)).toEqual({
      name: "overall",
      description: "One line.",
      text,
      sha: blobSha(text),
    });
  });

  it.each(SECTIONS)("rejects a rubric without %s", (missing) => {
    const text = rubricText(
      "overall",
      SECTIONS.filter((s) => s !== missing),
    );
    const err = failure(() => parse(FILE, text));
    expect(err.file).toBe(FILE);
    expect(err.message).toContain(missing);
  });

  it("rejects a name that differs from the file name", () => {
    const err = failure(() => parse(FILE, rubricText("other")));
    expect(err.file).toBe(FILE);
    expect(err.field).toBe("name");
  });

  it("rejects an unknown frontmatter key", () => {
    const err = failure(() =>
      parse(FILE, rubricText("overall", SECTIONS, "owner: x\n")),
    );
    expect(err.file).toBe(FILE);
    expect(err.field).toBe("owner");
  });
});

describe("loadRubrics", () => {
  it("returns the good rubric and one error for the bad file", () => {
    const root = mkdtempSync(join(tmpdir(), "rubrics-"));
    const dir = join(root, "evals", "rubrics");
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, "good.md"), rubricText("good"));
    writeFileSync(
      join(dir, "bad.md"),
      rubricText(
        "bad",
        SECTIONS.filter((s) => s !== "## Output"),
      ),
    );
    const { rubrics, errors } = loadRubrics(root);
    expect([...rubrics.keys()]).toEqual(["good"]);
    expect(errors).toHaveLength(1);
    expect(errors[0]?.file).toBe(join(dir, "bad.md"));
  });

  it("is empty when the project has no evals/rubrics folder", () => {
    const root = mkdtempSync(join(tmpdir(), "rubrics-"));
    const { rubrics, errors } = loadRubrics(root);
    expect(rubrics.size).toBe(0);
    expect(errors).toEqual([]);
  });
});

describe("loadProfiles and rubrics", () => {
  /** A project root with one profile `x` whose frontmatter has `extra`. */
  function project(extra: string, rubric?: string) {
    const root = mkdtempSync(join(tmpdir(), "profiles-rubrics-"));
    const dir = join(root, "evals", "profiles");
    mkdirSync(dir, { recursive: true });
    const file = join(dir, "x.md");
    writeFileSync(
      file,
      `---\nname: x\ndescription: d\nscorecard: [success]\n${extra}---\nbody\n`,
    );
    if (rubric) {
      const rubrics = join(root, "evals", "rubrics");
      mkdirSync(rubrics, { recursive: true });
      writeFileSync(join(rubrics, `${rubric}.md`), rubricText(rubric));
    }
    return { agents: join(root, "agents"), file };
  }

  const DIMENSION =
    "dimensions:\n  - { name: d, grader: judge, rubric: nope }\n";

  it("rejects a profile whose rubrics list names a missing rubric", () => {
    const { agents, file } = project("rubrics: [nope]\n");
    const { profiles, errors } = loadProfiles(agents);
    expect(profiles).toEqual([]);
    expect(errors).toHaveLength(1);
    expect(errors[0]?.file).toBe(file);
    expect(errors[0]?.field).toBe("rubrics");
    expect(errors[0]?.message).toContain("nope");
  });

  it("rejects a judge dimension whose rubric has no file", () => {
    const { agents, file } = project(DIMENSION);
    const { profiles, errors } = loadProfiles(agents);
    expect(profiles).toEqual([]);
    expect(errors).toHaveLength(1);
    expect(errors[0]?.file).toBe(file);
    expect(errors[0]?.field).toBe("dimensions");
    expect(errors[0]?.message).toContain("nope");
  });

  it("loads the profile when the rubric file exists", () => {
    const { agents } = project(`rubrics: [nope]\n${DIMENSION}`, "nope");
    const { profiles, errors } = loadProfiles(agents);
    expect(errors).toEqual([]);
    expect(profiles.map((p) => p.name)).toEqual(["x"]);
  });
});

describe("the profiles of this repo and their rubrics", () => {
  const { profiles, errors } = loadProfiles(join(ROOT, "agents"));
  const rubricsOf = (name: string) =>
    profiles.find((p) => p.name === name)?.rubrics;

  it("gives the writer three rubrics and the lead two, with no error", () => {
    expect(errors).toEqual([]);
    expect(rubricsOf("writer")).toEqual([
      "covers-request",
      "sourced-claims",
      "overall",
    ]);
    expect(rubricsOf("lead")).toEqual(["delegated-right", "overall"]);
  });

  it.each(["checker", "coder", "default", "operator", "team"])(
    "gives %s the overall rubric only",
    (name) => {
      expect(rubricsOf(name)).toEqual(["overall"]);
    },
  );
});

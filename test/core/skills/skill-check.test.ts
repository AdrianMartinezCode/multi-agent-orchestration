import { existsSync, readdirSync, readFileSync } from "node:fs";
import { join, relative } from "node:path";
import { fileURLToPath } from "node:url";
import { describe, expect, it } from "vitest";
import { splitFrontmatter } from "../../../src/adapters/out/definitions/frontmatter.ts";
import {
  type CheckedSkill,
  checkSkill,
  type OtherSkill,
} from "../../../src/features/skills/domain/model/skill-check.ts";
import {
  LIKENESS_LIMIT,
  likeness,
} from "../../../src/features/skills/domain/model/skill-similarity.ts";

type File = CheckedSkill["files"][number];

const HEAD = "---\nname: demo\n---\n";
const md = (body = "Do the thing.") => `${HEAD}${body}\n`;
const file = (path: string, text = "notes"): File => ({ path, text });
const main = (text = md()) => file("SKILL.md", text);
const front = (over: Record<string, unknown> = {}) => ({
  data: { name: "demo", description: "Cuts a release.", ...over },
});
const draft = (over: Partial<CheckedSkill> = {}): CheckedSkill => ({
  name: "demo",
  scope: "global",
  files: [main()],
  frontmatter: front(),
  ...over,
});
const holding = (...files: File[]) => draft({ files: [main(), ...files] });
const other = (over: Partial<OtherSkill> = {}): OtherSkill => ({
  name: "elsewhere",
  scope: "global",
  description: "Paints fences.",
  ...over,
});

const problem = (at: string, level = "error") => ({
  at,
  level,
  problem: expect.any(String),
});
const expectValid = (skill: CheckedSkill, others: OtherSkill[] = []) => {
  expect(checkSkill(skill, others)).toEqual([]);
};
const expectOne = (
  skill: CheckedSkill,
  at: string,
  others: OtherSkill[] = [],
  level = "error",
) => {
  expect(checkSkill(skill, others)).toEqual([problem(at, level)]);
};
/** At least one error, and every one at one of `ats`. */
const expectOnlyAt = (skill: CheckedSkill, ...ats: string[]) => {
  const found = checkSkill(skill, []);
  expect(found).not.toEqual([]);
  for (const one of found) {
    expect(ats).toContain(one.at);
    expect(one.level).toBe("error");
  }
};

// Built by concatenation, so this file holds no literal secret.
const token = "ghp_" + "aB3dE5gH7j".repeat(4);

describe("checkSkill of the name and the scope", () => {
  it("finds nothing in a good skill", () => {
    expectValid(draft(), [other()]);
  });

  it("reports a name that is not a skill name", () => {
    const bad = { name: "Bad_Name" };
    expectOne(draft({ ...bad, frontmatter: front(bad) }), "name");
  });

  it("reports a frontmatter name that is not the name", () => {
    expectOne(draft({ frontmatter: front({ name: "demos" }) }), "name");
  });

  it.each([
    ["global", "project:a"],
    ["project:a", "global"],
  ])("reports a %s skill also in %s", (scope, taken) => {
    const others = [other({ name: "demo", scope: taken })];
    expectOne(draft({ scope }), "scope", others);
  });

  it.each([
    ["itself", "global", { name: "demo" }],
    ["two projects", "project:a", { name: "demo", scope: "project:b" }],
    ["another name", "global", { scope: "project:a" }],
  ])("finds no clash in %s", (_name, scope, taken) => {
    expectValid(draft({ scope }), [other(taken)]);
  });
});

describe("checkSkill of the description", () => {
  it.each([
    ["no", undefined],
    ["a numeric", 7],
    ["an empty", ""],
    ["a blank", "  \n "],
    ["a too long", "x".repeat(1025)],
  ])("reports %s description", (_name, description) => {
    const frontmatter = front({ description });
    expectOne(draft({ frontmatter }), "description");
  });

  it.each([1, 1024])("accepts a description of %i characters", (length) => {
    const frontmatter = front({ description: "x".repeat(length) });
    expectValid(draft({ frontmatter }));
  });

  it("counts the description as it is stored, trimmed", () => {
    const description = `  ${"x".repeat(1024)} \n`;
    expectValid(draft({ frontmatter: front({ description }) }));
  });

  it("warns of a description like another skill's, naming it", () => {
    const twin = other({
      name: "shipping",
      description: "alpha beta gamma delta epsilon",
    });
    const frontmatter = front({ description: "alpha beta gamma" });
    const found = checkSkill(draft({ frontmatter }), [twin]);
    expect(found).toEqual([problem("description", "warning")]);
    expect(found[0]?.problem).toContain("shipping");
  });

  it.each([
    ["an archived skill", { status: "archived" as const }],
    ["itself", { name: "demo" }],
  ])("does not compare with %s", (_name, over) => {
    const twin = other({ description: "Cuts a release.", ...over });
    expectValid(draft(), [twin]);
  });
});

describe("checkSkill of SKILL.md", () => {
  const lines = (count: number) =>
    HEAD + "line\n".repeat(count - HEAD.split("\n").length + 1);
  const sized = (bytes: number) => HEAD + "a".repeat(bytes - HEAD.length);

  it("reports a skill without SKILL.md", () => {
    expectOne(draft({ files: [file("notes.md")] }), "SKILL.md");
  });

  it("reports no body after the frontmatter", () => {
    expectOne(draft({ files: [main(`${HEAD}\n  \n`)] }), "SKILL.md");
  });

  it("reports more than 65536 bytes", () => {
    expectValid(draft({ files: [main(sized(65536))] }));
    const wide = md("é".repeat(32768));
    expectOne(draft({ files: [main(wide)] }), "SKILL.md");
  });

  it("warns of more than 500 lines", () => {
    expectValid(draft({ files: [main(lines(500))] }));
    const long = draft({ files: [main(lines(501))] });
    expectOne(long, "SKILL.md", [], "warning");
  });

  it("reports a frontmatter problem and nothing that hangs on it", () => {
    expectOne(draft({ frontmatter: { problem: "invalid YAML" } }), "SKILL.md");
  });

  it("does not repeat a frontmatter problem that quotes a secret", () => {
    const skill = draft({
      files: [main(md(token))],
      frontmatter: { problem: `invalid YAML near ${token}` },
    });
    const found = checkSkill(skill, []);
    expect(found).toContainEqual(problem("SKILL.md"));
    expect(JSON.stringify(found)).not.toContain(token);
  });

  it.each([null, [], "text"])("reports frontmatter that is %j", (data) => {
    const found = checkSkill(draft({ frontmatter: { data } }), []);
    expect(found).toContainEqual(problem("SKILL.md"));
  });

  it.each(["allowed-tools", "hooks", "model", "context", "agent", "made-up"])(
    "refuses the frontmatter key %s",
    (key) => {
      expectOne(draft({ frontmatter: front({ [key]: "x" }) }), "SKILL.md");
    },
  );

  it("accepts every allowed frontmatter key", () => {
    const frontmatter = front({
      license: "MIT",
      compatibility: "any",
      metadata: {},
      version: 2,
      "argument-hint": "[path]",
      "user-invocable": true,
    });
    expectValid(draft({ frontmatter }));
  });

  it.each(["Branch: !`git branch`", "!`ls`", "```!\nls\n```"])(
    "refuses load-time shell in %j",
    (body) => {
      expectOne(draft({ files: [main(md(body))] }), "SKILL.md");
    },
  );

  it.each([
    "```js\nif (!document.x) return;\n```",
    "End it with `!`, `?` or a dot.",
  ])("lets %j through", (body) => {
    expectValid(draft({ files: [main(md(body))] }));
  });

  it.each([
    [
      "in a frontmatter line",
      "---\nname: demo\nlicense: MIT # x\rallowed-tools: Bash\n---\nDo it.\n",
    ],
    ["in the body", md("one\rtwo")],
    ["at the very end", `${md()}\r`],
  ])("refuses a lone carriage return %s", (_name, text) => {
    const found = checkSkill(draft({ files: [main(text)] }), []);
    expect(found).toEqual([
      {
        at: "SKILL.md",
        level: "error",
        problem: expect.stringMatching(/carriage return/i),
      },
    ]);
  });

  it("accepts CRLF line ends", () => {
    expectValid(draft({ files: [main(md().replaceAll("\n", "\r\n"))] }));
  });
});

describe("checkSkill of the files", () => {
  const many = (count: number) =>
    Array.from({ length: count }, (_, i) => file(`ref/${i}.md`));

  it("reports more than 80 files", () => {
    expectValid(holding(...many(79)));
    expectOne(holding(...many(80)), "skill");
  });

  it("reports more than 1048576 bytes together", () => {
    const full = many(5).map((f) => file(f.path, "a".repeat(204800)));
    const rest = 1048576 - 5 * 204800 - md().length;
    expectValid(holding(...full, file("rest.md", "a".repeat(rest))));
    const over = file("rest.md", "a".repeat(rest + 1));
    expectOne(holding(...full, over), "skill");
  });

  it("reports a file over 204800 bytes", () => {
    expectValid(holding(file("big.md", "a".repeat(204800))));
    expectOne(holding(file("big.md", "é".repeat(102401))), "big.md");
  });

  it.each([
    "/etc/x",
    "../x",
    "a/../b",
    ".hidden",
    "a/.git/x",
    "a//b",
    "a/",
    "",
    "a\\b.md",
    "a\u0001b",
  ])("reports the path %j", (path) => {
    expectOnlyAt(holding(file(path)), path);
  });

  it.each([
    ["the same path twice", "a.md", "a.md"],
    ["paths that differ only in case", "Ref.md", "ref.md"],
    ["folders that differ only in case", "Ref/a.md", "ref/b.md"],
  ])("reports %s", (_name, first, second) => {
    expectOnlyAt(holding(file(first), file(second)), first, second);
  });

  it.each([
    ["a file then a folder", "a", "a", "a/b"],
    ["a folder then a file", "a", "a/b", "a"],
    ["a folder deeper down", "x/a", "x/a", "x/a/b/c"],
  ])("reports a path that is also %s", (_name, at, first, second) => {
    expectOne(holding(file(first), file(second)), at);
  });

  it("accepts a file beside a folder whose name starts with its own", () => {
    expectValid(holding(file("a"), file("ab/c")));
  });

  it.each([
    ["a NUL", "a\u0000b"],
    ["a lone surrogate", "a\ud800b"],
  ])("reports text with %s", (_name, text) => {
    expectOne(holding(file("a.md", text)), "a.md");
  });
});

describe("checkSkill of secrets", () => {
  it("names the kind of a secret in a file, never the secret", () => {
    const found = checkSkill(holding(file("a.md", `t = ${token}`)), []);
    expect(found).toEqual([problem("a.md")]);
    expect(found[0]?.problem).toContain("GitHub token");
    expect(JSON.stringify(found)).not.toContain(token);
  });

  it.each(["server.pem", "prod.env"])("reports the secret file %s", (path) => {
    const found = checkSkill(holding(file(path)), []);
    expect(found).toEqual([problem(path)]);
    expect(found[0]?.problem).toContain("secret file");
  });

  it.each([
    ["a path", [`notes/${token}.md`]],
    ["a bad path", [`../${token}`]],
    ["a repeated path", [`${token}.md`, `${token}.md`]],
  ])("names %s that holds a secret by its index", (_name, paths) => {
    const found = checkSkill(holding(...paths.map((p) => file(p))), []);
    expect(found).not.toEqual([]);
    for (const one of found) expect(one.at).toMatch(/^file [23]$/);
    expect(JSON.stringify(found)).not.toContain(token);
  });

  it("returns every problem in one pass", () => {
    const bad = draft({
      name: "Bad_Name",
      frontmatter: front({ name: "Bad_Name" }),
      files: [main(), file("../x"), file("a.md", token)],
    });
    const found = checkSkill(bad, []);
    expect(new Set(found.map((p) => p.at))).toEqual(
      new Set(["name", "../x", "a.md"]),
    );
    expect(JSON.stringify(found)).not.toContain(token);
  });
});

describe("the skills of this repository", () => {
  const root = fileURLToPath(new URL("../../../", import.meta.url));
  const folders = (dir: string) =>
    existsSync(join(root, dir))
      ? readdirSync(join(root, dir), { withFileTypes: true })
          .filter((entry) => entry.isDirectory())
          .map((entry) => `${dir}/${entry.name}`)
      : [];
  const utf8 = new TextDecoder("utf-8", { fatal: true });

  const read = (folder: string) => {
    const base = join(root, folder);
    const files = readdirSync(base, { recursive: true, withFileTypes: true })
      .filter((entry) => entry.isFile())
      .map((entry) => join(entry.parentPath, entry.name))
      .map((path) =>
        file(relative(base, path), utf8.decode(readFileSync(path))),
      );
    const text = files.find((f) => f.path === "SKILL.md")?.text ?? "";
    const { data } = splitFrontmatter(text, `${folder}/SKILL.md`);
    const name = folder.slice(folder.lastIndexOf("/") + 1);
    const { description } = data as { description: string };
    return {
      folder,
      skill: { name, scope: "global", files, frontmatter: { data } },
      listed: { name, scope: "global", description },
    };
  };

  const all = () =>
    [
      ...folders("agents").flatMap((agent) => folders(`${agent}/skills`)),
      ...folders("shared/skills"),
    ].map(read);

  it("have no error", () => {
    const skills = all();
    expect(skills.length).toBeGreaterThanOrEqual(60);
    const offenders = skills.flatMap((one) => {
      const others = skills.filter((s) => s !== one).map((s) => s.listed);
      return checkSkill(one.skill, others)
        .filter((p) => p.level === "error")
        .map((p) => `${one.folder}: ${p.at} ${p.problem}`);
    });
    expect(offenders).toEqual([]);
  });

  it("have no two descriptions at the likeness limit", () => {
    const skills = all().map((s) => s.listed);
    let highest = { score: 0, pair: "" };
    for (const a of skills)
      for (const b of skills) {
        if (a.name === b.name) continue;
        const score = likeness(a.description, b.description);
        if (score > highest.score)
          highest = { score, pair: `${a.name} / ${b.name}` };
      }
    expect(highest.score, highest.pair).toBeLessThan(LIKENESS_LIMIT);
  });
});

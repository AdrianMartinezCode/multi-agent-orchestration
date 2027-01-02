// A test that reads eval files must be one a landing of eval cases runs, and
// one that reads docs-only files must be one `pnpm check:docs` runs.
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { describe, expect, it } from "vitest";
import { DOCS_TESTS } from "../scripts/lib/docs-tests.ts";
import {
  docsFile,
  evalFile,
  fromLibrary,
  recordedDocsReads,
  recordedEvalReads,
  unlisted,
  unlistedDocs,
} from "./eval-reads-guard.ts";

const ROOT = join(import.meta.dirname, "..");

describe("docsFile", () => {
  it.each(["README.md", "docs/a/b.md", "web/index.html", "package.json"])(
    "names the docs-only file %s relative to the root",
    (file) => {
      expect(docsFile(ROOT, join(ROOT, file))).toBe(file);
    },
  );

  it.each([
    join(ROOT, "agents/x/agent.md"),
    join(ROOT, "test/fixtures/package.json"),
    join(ROOT, "web/src/main.tsx"),
    join(ROOT, "../README.md"),
    3,
  ])("is undefined for %s", (path) => {
    expect(docsFile(ROOT, path)).toBeUndefined();
  });
});

describe("unlistedDocs", () => {
  it("accepts a test file that read no docs-only file", () => {
    expect(unlistedDocs("test/other.test.ts", new Set())).toBeUndefined();
  });

  it("accepts the reads of a listed test", () => {
    expect(unlistedDocs("test/layers.test.ts", ["README.md"])).toBeUndefined();
  });

  it("reports the reads of a test check:docs does not run", () => {
    const message = unlistedDocs("test/other.test.ts", ["README.md"]);
    expect(message).toContain("test/other.test.ts");
    expect(message).toContain("README.md");
    expect(message).toContain("scripts/lib/docs-tests.ts");
  });

  it("lists only test files that exist", () => {
    for (const file of DOCS_TESTS) {
      expect(existsSync(join(ROOT, file)), file).toBe(true);
    }
  });
});

describe("fromLibrary", () => {
  const stack = (caller: string) =>
    `Error\n    at apply (${ROOT}/test/setup-eval-reads.ts:1:1)\n    at ${caller}\n    at ${ROOT}/test/a.test.ts:1:1`;

  it.each([
    `read (${ROOT}/node_modules/vite/dist/a.js:1:1)`,
    "read (node:internal/modules/a:1:1)",
  ])("is true when %s reads", (caller) => {
    expect(fromLibrary(stack(caller))).toBe(true);
  });

  it("is false when the repo's own code reads", () => {
    expect(fromLibrary(stack(`read (${ROOT}/src/a.ts:1:1)`))).toBe(false);
  });
});

describe("recordedDocsReads", () => {
  it("records a readFileSync of a docs-only file, package.json too", () => {
    readFileSync(join(ROOT, "README.md"), "utf8");
    readFileSync(join(ROOT, "package.json"), "utf8");
    expect([...recordedDocsReads()]).toEqual(
      expect.arrayContaining(["README.md", "package.json"]),
    );
  });
});

describe("evalFile", () => {
  it.each([
    "agentbus/agents/x/evals/regression/a.md",
    "agentbus/teams/x/evals/a.md",
    "agentbus/evals/fixtures/a/b.txt",
    "agentbus/evals/rubrics/a.md",
  ])("names the eval file %s relative to the root", (file) => {
    expect(evalFile(ROOT, join(ROOT, file))).toBe(file);
  });

  it("takes a file URL and a path relative to the working folder", () => {
    const file = "agentbus/evals/rubrics/overall.md";
    expect(evalFile(ROOT, pathToFileURL(join(ROOT, file)))).toBe(file);
    expect(evalFile(process.cwd(), file)).toBe(file);
  });

  it.each([
    join(ROOT, "agentbus/agents/x/agent.md"),
    join(ROOT, "agentbus/evals/profiles/a.md"),
    join(ROOT, "agentbus/agents/x/evals"),
    join(ROOT, "agentbus/evals/rubrics"),
    join(ROOT, "evals/rubrics/a.md"),
    join(ROOT, "../elsewhere/agentbus/evals/rubrics/a.md"),
    3,
  ])("is undefined for %s", (path) => {
    expect(evalFile(ROOT, path)).toBeUndefined();
  });
});

describe("unlisted", () => {
  const read = "agentbus/evals/rubrics/overall.md";

  it("accepts a test file that read no eval file", () => {
    expect(unlisted("test/other.test.ts", new Set())).toBeUndefined();
  });

  it.each([
    "test/features/store-golden.test.ts",
    "test/features/evals/a.test.ts",
  ])("accepts eval reads of the landing test %s", (testFile) => {
    expect(unlisted(testFile, [read])).toBeUndefined();
  });

  it.each(["test/other.test.ts", "test/features/evals-other.test.ts"])(
    "reports eval reads of %s, which no landing runs",
    (testFile) => {
      const message = unlisted(testFile, [read]);
      expect(message).toContain(testFile);
      expect(message).toContain(read);
      expect(message).toContain(
        "src/features/evals/domain/model/landing-tests.ts",
      );
    },
  );
});

describe("recordedEvalReads", () => {
  it("records a readFileSync of an eval file", () => {
    readFileSync(join(ROOT, "agentbus/evals/rubrics/overall.md"), "utf8");
    expect([...recordedEvalReads()]).toContain(
      "agentbus/evals/rubrics/overall.md",
    );
  });

  it("records a promises readFile of an eval file", async () => {
    await readFile(
      join(ROOT, "agentbus/evals/rubrics/covers-request.md"),
      "utf8",
    );
    expect([...recordedEvalReads()]).toContain(
      "agentbus/evals/rubrics/covers-request.md",
    );
  });

  it("records nothing for statSync and readdirSync", () => {
    const before = [...recordedEvalReads()];
    statSync(join(ROOT, "agentbus/evals/rubrics/no-uv-run.md"));
    readdirSync(join(ROOT, "agentbus/evals/rubrics"));
    expect([...recordedEvalReads()]).toEqual(before);
  });

  it("is filled by a setup file of the vitest config", () => {
    expect(readFileSync(join(ROOT, "vitest.config.ts"), "utf8")).toContain(
      '"test/setup-eval-reads.ts"',
    );
  });
});

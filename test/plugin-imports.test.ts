// The import scanner for a plugin's code (ADR 0154): a lexer, so comments,
// strings, templates and escapes cannot hide an import or invent one.
import { describe, expect, it } from "vitest";
import { importRefs } from "../src/core/domain/plugin-imports.ts";

const specifiers = (source: string): string[] =>
  importRefs(source).flatMap((r) =>
    r.kind === "specifier" ? [r.specifier] : [],
  );
const dynamic = (source: string): boolean =>
  importRefs(source).some((r) => r.kind === "dynamic");

describe("importRefs", () => {
  it("finds every static form", () => {
    const source = [
      'import a from "./a.ts";',
      "import { b, c as d } from './b.ts';",
      'import * as e from "./e.ts";',
      'import "./side.ts";',
      'export * from "./x.ts";',
      'export { y } from "./y.ts";',
      'export * as z from "./z.ts";',
      'import type { T } from "./t.ts";',
      'import j from "./data.json" with { type: "json" };',
      'import {\n  m,\n  n,\n} from "./multi.ts";',
    ].join("\n");
    expect(specifiers(source)).toEqual([
      "./a.ts",
      "./b.ts",
      "./e.ts",
      "./side.ts",
      "./x.ts",
      "./y.ts",
      "./z.ts",
      "./t.ts",
      "./data.json",
      "./multi.ts",
    ]);
    expect(dynamic(source)).toBe(false);
  });

  it("sees an import with a quote, a semicolon or a paren in a comment before from", () => {
    expect(
      specifiers(
        "import { x /* the 'fast' path; (really) */ } from \"../../../src/x.ts\";",
      ),
    ).toEqual(["../../../src/x.ts"]);
    expect(specifiers('import x // it\'s "fine"\n  from "./a.ts";')).toEqual([
      "./a.ts",
    ]);
  });

  it("decodes the escapes of a specifier", () => {
    expect(specifiers('import x from "\\u002e./x.ts";')).toEqual(["../x.ts"]);
    expect(specifiers("import x from '\\x2e\\x2e/x.ts';")).toEqual(["../x.ts"]);
    expect(specifiers('import x from "\\u{2e}\\u{2e}/x.ts";')).toEqual([
      "../x.ts",
    ]);
    expect(specifiers('import x from "./a\\\nb.ts";')).toEqual(["./ab.ts"]);
  });

  it("reports import() as dynamic, with or without a comment before the paren", () => {
    expect(dynamic('const m = await import("./a.ts");')).toBe(true);
    expect(dynamic('const m = await import /* */ ("./a.ts");')).toBe(true);
    expect(dynamic("const m = await import(name);")).toBe(true);
    expect(dynamic('import // x\n ("./a.ts");')).toBe(true);
  });

  it("reports require and createRequire as dynamic", () => {
    expect(dynamic('const m = require("./a.ts");')).toBe(true);
    expect(dynamic("const r = createRequire(import.meta.url);")).toBe(true);
    expect(dynamic('import { createRequire } from "node:module";')).toBe(true);
  });

  it("allows import.meta and names that only contain the words", () => {
    expect(importRefs("const u = import.meta.url;")).toEqual([]);
    expect(importRefs("const important = 1; const requires = 2;")).toEqual([]);
    expect(importRefs("o.import = 1;")).toEqual([]);
  });

  it("ignores import text inside strings, comments and templates", () => {
    const source = [
      "const a = 'import x from \"./nope.ts\"';",
      '// import "./line.ts"',
      '/* import "./block.ts"; import("./b.ts") */',
      `const t = \`import "./tpl.ts" $\{"a"} import(x) $\{\`}\`}\`;`,
    ].join("\n");
    expect(importRefs(source)).toEqual([]);
  });

  it("is not thrown off by a regex literal holding a quote", () => {
    expect(specifiers("const r = /'/g;\nimport x from './a.ts';")).toEqual([
      "./a.ts",
    ]);
    expect(specifiers('const r = /["`]/;\nimport "./b.ts";')).toEqual([
      "./b.ts",
    ]);
    expect(
      specifiers("const q = 4 / 2; const s = '/'; import './c.ts';"),
    ).toEqual(["./c.ts"]);
  });

  it("does not take an export without from for an import", () => {
    expect(
      importRefs(
        'export const from = 1;\nexport default { tools: [] };\nexport { a, b };\nconst s = "x";',
      ),
    ).toEqual([]);
  });

  it("does not throw on an unterminated string, comment or template", () => {
    expect(() => importRefs('import x from "./a.ts')).not.toThrow();
    expect(() => importRefs("/* never closed")).not.toThrow();
    expect(() => importRefs("const t = `open ${")).not.toThrow();
  });
});

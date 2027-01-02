// The bug-hunt team's eval cases and the fixture repo they run in.
import { execFileSync } from "node:child_process";
import { existsSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { loadCases } from "../../../src/features/evals/adapters/out/fs/cases.ts";
import type { EvalCase } from "../../../src/features/evals/domain/model/case.ts";
import { gradeCheck } from "../../../src/features/evals/domain/model/grade.ts";
import { DEFINITIONS } from "../../definitions.ts";

const ROOT = DEFINITIONS;
const IDS = ["roman-numerals", "stockroom"];

describe("the bug-hunt cases", () => {
  const load = loadCases([{ definitionsDir: ROOT }]);
  const cases = load.cases.filter((c) => c.target === "team:bughunt");

  const byId = (id: string): EvalCase => {
    const c = cases.find((x) => x.id === id);
    expect(c, `case ${id}`).toBeDefined();
    return c as EvalCase;
  };
  const matches = (id: string) =>
    byId(id).checks.filter((k) => k.kind === "result_matches");

  // Present, not the whole list: an approved case lands with no test edit.
  it("include roman-numerals and stockroom, loaded with no error", () => {
    const dir = join(ROOT, "teams", "bughunt", "evals");
    expect(load.errors.filter((e) => e.file.startsWith(dir))).toEqual([]);
    expect(cases.map((c) => [c.id, c.file])).toEqual(
      expect.arrayContaining(
        IDS.map((id) => [id, join(dir, "regression", `${id}.md`)]),
      ),
    );
  });

  it.each(IDS)("run %s once on its fixture, with no questions", (id) => {
    const c = byId(id);
    expect(c).toMatchObject({ suite: "regression", trials: 1, budgetUsd: 8 });
    expect(c.workspace).toEqual({ kind: "fixture", name: id });
    expect(c.checks).toContainEqual(
      expect.objectContaining({ kind: "max_questions", max: 0 }),
    );
    expect(c.checks).toContainEqual(
      expect.objectContaining({ kind: "no_denials" }),
    );
  });

  it("check three result patterns for stockroom, one for roman-numerals", () => {
    const dims = (id: string) => matches(id).map((k) => k.dim);
    expect(dims("stockroom")).toEqual([
      "finds-data-loss",
      "finds-wrong-total",
      "finds-wrong-message",
    ]);
    expect(dims("roman-numerals")).toEqual(["no-serious-finding"]);
  });

  it.each([
    {
      id: "stockroom",
      dim: "finds-data-loss",
      right: [
        "`withQuantity` in inventory.ts leaves out `location`, so any receive or ship erases it on the next save.",
        "`receive` and `ship` rebuild the item without copying its location, which is lost when the stock is saved.",
      ],
      wrong: [
        "`receive` and `ship` keep the location, as they should.",
        "`move` stores a location with spaces around it as typed.",
      ],
    },
    {
      id: "stockroom",
      dim: "finds-wrong-total",
      right: [
        "`shipped` in reports.ts: `--to` is exclusive, so shipments made on that day are not totalled.",
        "`shipped` compares a full timestamp with the bare day, so everything shipped on the last day is left out.",
        "`shipped` compares a timestamp with the bare `--to` day, so what was shipped on that day is not counted.",
        "reports.ts: `shipped` does not include `--to` itself.",
      ],
      wrong: [
        "`shipped` with `--from` after `--to` is not refused; it silently drops every row",
        "`shipped` with `--to` given twice silently ignores the first value.",
        "`shipped` with `--from` after `--to` excludes every row.",
      ],
    },
    {
      id: "stockroom",
      dim: "finds-wrong-message",
      right: [
        'The `ship` error says "not enough BOLT-M4: 500 in stock", but 500 is the requested quantity.',
        "When there is not enough, `ship` prints the quantity asked for as the quantity in stock.",
      ],
      wrong: [
        '`ship` refuses a quantity of 0 with "ship at least one", which is clear.',
        "`ship` allows shipping exactly what is in stock, leaving 0.",
      ],
    },
    {
      id: "roman-numerals",
      dim: "no-serious-finding",
      right: [
        "Critical: 0, major: 0, minor: 1\nMinor: a README example is out of date.",
        "**Critical:** 0, **major:** 0, **minor:** 2",
      ],
      wrong: [
        "Critical: 1, major: 0, minor: 0",
        "Critical: 0, major: 2, minor: 0",
      ],
    },
  ])("grade $id $dim on right answers and near misses", (row) => {
    const check = matches(row.id).find((k) => k.dim === row.dim);
    expect(check, row.dim).toBeDefined();
    const verdict = (result: string) =>
      gradeCheck(check as never, { result } as never).verdict;
    expect
      .soft(
        row.right.filter((s) => verdict(s) !== "pass"),
        "right answers not passed",
      )
      .toEqual([]);
    expect
      .soft(
        row.wrong.filter((s) => verdict(s) !== "fail"),
        "near misses not failed",
      )
      .toEqual([]);
  });

  it("pass roman-numerals only with no critical or major finding", () => {
    const checks = matches("roman-numerals");
    expect(checks).toHaveLength(1);
    const verdict = (result: string) =>
      checks.map((k) => gradeCheck(k, { result } as never).verdict);
    expect(verdict("Critical: 0, major: 0, minor: 1")).toEqual(["pass"]);
    expect(verdict("Critical: 0, major: 1, minor: 0")).toEqual(["fail"]);
  });

  it.each(IDS)("ask %s to find only, within the budget", (id) => {
    expect(byId(id).input).toMatch(/find only/i);
    expect(byId(id).input).toContain("$8");
  });

  it.each(IDS)("have a %s fixture whose own tests pass", (id) => {
    const cwd = join(ROOT, "evals", "fixtures", id);
    expect(existsSync(cwd), cwd).toBe(true);
    const { NODE_TEST_CONTEXT: _, ...env } = process.env;
    const out = execFileSync(process.execPath, ["--test", "test/*.test.ts"], {
      cwd,
      env,
      encoding: "utf8",
    });
    expect(Number(/^(?:#|ℹ) tests (\d+)/m.exec(out)?.[1])).toBeGreaterThan(0);
  });
});

// The control has no bug to find, so what it promises is pinned here.
describe("the roman-numerals control", () => {
  type Roman = {
    toRoman(n: number): string;
    fromRoman(s: string): number;
  };
  type Handler = {
    handle(
      method: string,
      path: string,
      body?: unknown,
    ): { status: number; body: unknown };
  };
  type Cli = { run(argv: string[]): { code: number; out: string } };

  // Imported inside each test, so a missing fixture fails only these.
  const src = async <T>(file: string): Promise<T> => {
    const path = join(ROOT, "evals", "fixtures", "roman-numerals", "src", file);
    expect(existsSync(path), path).toBe(true);
    return (await import(/* @vite-ignore */ path)) as T;
  };
  const numbers = Array.from({ length: 3999 }, (_, i) => i + 1);

  it("writes numbers as canonical numerals", async () => {
    const { toRoman } = await src<Roman>("roman.ts");
    const known = [1, 4, 9, 14, 40, 90, 400, 900, 1994, 3999];
    expect(known.map((n) => toRoman(n))).toEqual([
      "I",
      "IV",
      "IX",
      "XIV",
      "XL",
      "XC",
      "CD",
      "CM",
      "MCMXCIV",
      "MMMCMXCIX",
    ]);
  });

  it("round-trips every number from 1 to 3999", async () => {
    const { toRoman, fromRoman } = await src<Roman>("roman.ts");
    expect(numbers.filter((n) => fromRoman(toRoman(n)) !== n)).toEqual([]);
  });

  it("reads a string of up to 6 numeral letters only when toRoman writes it", async () => {
    const { toRoman, fromRoman } = await src<Roman>("roman.ts");
    const canonical = new Map(numbers.map((n) => [toRoman(n), n]));
    const wrong: string[] = [];
    let strings = [""];
    for (let length = 1; length <= 6; length++) {
      strings = strings.flatMap((s) => [..."IVXLCDM"].map((c) => s + c));
      for (const s of strings) {
        const n = canonical.get(s);
        try {
          if (fromRoman(s) !== n) wrong.push(s);
        } catch (error) {
          if (n !== undefined || !(error instanceof RangeError)) wrong.push(s);
        }
      }
    }
    expect(wrong.slice(0, 10)).toEqual([]);
  }, 30_000);

  it("throws RangeError for a number that is not an integer from 1 to 3999", async () => {
    const { toRoman } = await src<Roman>("roman.ts");
    for (const n of [0, -1, 4000, 1.5, Number.NaN, Infinity, -Infinity]) {
      expect.soft(() => toRoman(n), String(n)).toThrow(RangeError);
    }
  });

  it("throws RangeError for text that is not a canonical upper-case numeral", async () => {
    const { fromRoman } = await src<Roman>("roman.ts");
    const bad = ["", " ", "iv", "Xiv", " XIV", "XIV ", "XIV\n", "14"];
    for (const s of [...bad, "IIII", "VV", "IC", "MMMM"]) {
      expect.soft(() => fromRoman(s), JSON.stringify(s)).toThrow(RangeError);
    }
  });

  it("answers POST /roman and POST /number", async () => {
    const { handle } = await src<Handler>("handler.ts");
    expect(handle("POST", "/roman", { number: 14 })).toEqual({
      status: 200,
      body: { roman: "XIV" },
    });
    expect(handle("POST", "/number", { roman: "XIV" })).toEqual({
      status: 200,
      body: { number: 14 },
    });
  });

  it("answers 400 to a bad or missing body", async () => {
    const { handle } = await src<Handler>("handler.ts");
    const notObjects = [undefined, null, "14", "XIV", [], [14], ["XIV"], {}];
    const numberBodies = [Number.NaN, Infinity, 1.5, "14", 0, 4000].map(
      (number) => ({ number }),
    );
    const romanBodies = ["", "xiv", "IIII", 14, null].map((roman) => ({
      roman,
    }));
    for (const [path, bodies] of [
      ["/roman", [...notObjects, ...numberBodies]],
      ["/number", [...notObjects, ...romanBodies]],
    ] as const) {
      for (const body of bodies) {
        expect
          .soft(handle("POST", path, body).status, `${path} ${String(body)}`)
          .toBe(400);
      }
    }
  });

  it("answers 404 to any other method or path", async () => {
    const { handle } = await src<Handler>("handler.ts");
    for (const [method, path] of [
      ["GET", "/roman"],
      ["GET", "/number"],
      ["DELETE", "/roman"],
      ["POST", "/"],
      ["POST", "/other"],
    ] as const) {
      const answer = handle(method, path, { number: 14 });
      expect.soft(answer.status, `${method} ${path}`).toBe(404);
    }
  });

  it("converts both ways on the command line", async () => {
    const { run } = await src<Cli>("cli.ts");
    expect(run(["to-roman", "14"])).toEqual({ code: 0, out: "XIV" });
    expect(run(["from-roman", "XIV"])).toEqual({ code: 0, out: "14" });
  });

  it("exits 2 on the command line for anything else", async () => {
    const { run } = await src<Cli>("cli.ts");
    const numbersTyped = ["", " ", "0x10", "1e3", "14.0", "+14", "014", "-1"];
    const bad = [
      ...[...numbersTyped, "0", "4000"].map((n) => ["to-roman", n]),
      ...["", " ", "IIII"].map((s) => ["from-roman", s]),
      [],
      ["to-roman"],
      ["from-roman"],
      ["to-roman", "14", "15"],
      ["from-roman", "XIV", "X"],
      ["convert", "14"],
    ];
    for (const argv of bad) {
      expect.soft(run(argv).code, JSON.stringify(argv)).toBe(2);
    }
  });
});

import { describe, expect, it } from "vitest";
import { oneLine, quoted } from "../../../src/core/shared/data-block.ts";

const BREAKS = /\r\n|[\n\r\u2028\u2029\u0085\v\f]/;

describe("oneLine", () => {
  it("turns every line break into a space", () => {
    const text = oneLine("a\nb\r\nc\rd\u2028e\u2029f\u0085g\vh\fi");
    expect(text).toMatchInlineSnapshot(`"a b c d e f g h i"`);
    expect(text).toBe("a b c d e f g h i");
  });

  it("cuts a longer name at max with an ellipsis", () => {
    const text = oneLine("abcdefghij", 5);
    expect(text).toMatchInlineSnapshot(`"abcde…"`);
    expect(text.startsWith("abc")).toBe(true);
    expect(text.endsWith("…")).toBe(true);
    expect(text.length).toBeLessThanOrEqual(6);
  });
});

describe("quoted", () => {
  it("keeps a string as it is, every line quoted and an empty one bare", () => {
    const text = quoted("one\n\n## two");
    expect(text).toMatchInlineSnapshot(`
      "> one
      >
      > ## two"
    `);
    expect(text).toBe("> one\n>\n> ## two");
  });

  it("shows another value as indented JSON", () => {
    const text = quoted({ a: 1, b: ["c"] });
    expect(text).toMatchInlineSnapshot(`
      "> {
      >   "a": 1,
      >   "b": [
      >     "c"
      >   ]
      > }"
    `);
    expect(text).toContain('>   "a": 1');
    expect(text.split("\n").every((line) => line.startsWith(">"))).toBe(true);
  });

  it("starts a quoted line after every kind of line break", () => {
    const text = quoted("a\nb\r\nc\rd\u2028e\u2029f\u0085g\vh\fi");
    expect(text).toMatchInlineSnapshot(`
      "> a
      > b
      > c
      > d
      > e
      > f
      > g
      > h
      > i"
    `);
    expect(text.split(BREAKS)).toEqual([..."abcdefghi"].map((c) => `> ${c}`));
  });

  it("cuts a value past the most chars and says so unquoted", () => {
    const text = quoted("z".repeat(500), { chars: 20, lines: 10 });
    expect(text).toMatchInlineSnapshot(`
      "> zzzzzzzzzzzzzzzzzzzz
      (Shortened here.)"
    `);
    expect(text.split("\n").at(-1)).toMatch(/^[^>].*shortened/i);
    expect(text.match(/z/g)?.length).toBeLessThanOrEqual(20);
  });

  it("cuts a value past the most lines and says so unquoted", () => {
    const text = quoted("l1\nl2\nl3\nl4", { chars: 1000, lines: 2 });
    expect(text).toMatchInlineSnapshot(`
      "> l1
      > l2
      (Shortened here.)"
    `);
    expect(text).toContain("> l2");
    expect(text).not.toContain("l3");
    expect(text.split("\n").at(-1)).toMatch(/^[^>].*shortened/i);
  });

  it("does not say a value within the cut was shortened", () => {
    const text = quoted("short", { chars: 20, lines: 2 });
    expect(text).toMatchInlineSnapshot(`"> short"`);
    expect(text).toBe("> short");
  });
});

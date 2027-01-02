import { describe, expect, it } from "vitest";
import { table } from "../src/adapters/in/cli/table.ts";

describe("table", () => {
  it("pads each column to its widest cell and joins them by two spaces", () => {
    expect(
      table([
        ["a", "bbbb", "c"],
        ["aaa", "b", "d"],
      ]),
    ).toEqual(["a    bbbb  c", "aaa  b     d"]);
  });

  it("trims the end of each line", () => {
    expect(
      table([
        ["a", "long"],
        ["b", "x"],
        ["c", ""],
      ]),
    ).toEqual(["a  long", "b  x", "c"]);
  });

  it("takes rows of different length", () => {
    expect(table([["a"], ["bbb", "c", "d"], ["e", "ff"]])).toEqual([
      "a",
      "bbb  c   d",
      "e    ff",
    ]);
  });
});

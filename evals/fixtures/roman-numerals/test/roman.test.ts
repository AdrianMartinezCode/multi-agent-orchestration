import assert from "node:assert/strict";
import { test } from "node:test";
import { fromRoman, toRoman } from "../src/roman.ts";

test("writes a number as a numeral", () => {
  assert.equal(toRoman(1), "I");
  assert.equal(toRoman(1994), "MCMXCIV");
  assert.equal(toRoman(3999), "MMMCMXCIX");
});

test("every number survives the round trip", () => {
  for (let n = 1; n <= 3999; n++) assert.equal(fromRoman(toRoman(n)), n);
});

test("refuses a number outside 1 to 3999, or not whole", () => {
  for (const n of [0, -1, 4000, 1.5, Number.NaN, Number.POSITIVE_INFINITY]) {
    assert.throws(() => toRoman(n), RangeError);
  }
});

test("refuses text that is not a canonical numeral", () => {
  for (const s of ["", " ", "iv", "IIII", "IC", "MMMM", "XIV ", "XIV\n"]) {
    assert.throws(() => fromRoman(s), RangeError);
  }
});

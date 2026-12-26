const DIGITS: [number, string][] = [
  [1000, "M"],
  [900, "CM"],
  [500, "D"],
  [400, "CD"],
  [100, "C"],
  [90, "XC"],
  [50, "L"],
  [40, "XL"],
  [10, "X"],
  [9, "IX"],
  [5, "V"],
  [4, "IV"],
  [1, "I"],
];

/** The one canonical spelling of each number; also matches "". */
const CANONICAL = /^M{0,3}(CM|CD|D?C{0,3})(XC|XL|L?X{0,3})(IX|IV|V?I{0,3})$/;

/** The numeral for a whole number from 1 to 3999. */
export function toRoman(n: number): string {
  if (!Number.isInteger(n) || n < 1 || n > 3999) {
    throw new RangeError("expected a whole number from 1 to 3999");
  }
  let left = n;
  let out = "";
  for (const [value, letters] of DIGITS) {
    while (left >= value) {
      out += letters;
      left -= value;
    }
  }
  return out;
}

/** The number a canonical upper-case numeral stands for. */
export function fromRoman(s: string): number {
  if (s === "" || !CANONICAL.test(s)) {
    throw new RangeError(
      "expected an upper-case Roman numeral, I to MMMCMXCIX",
    );
  }
  let at = 0;
  let n = 0;
  for (const [value, letters] of DIGITS) {
    while (s.startsWith(letters, at)) {
      n += value;
      at += letters.length;
    }
  }
  return n;
}

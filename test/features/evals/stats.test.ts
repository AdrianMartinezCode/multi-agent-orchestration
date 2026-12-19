import { describe, expect, it } from "vitest";
import {
  cohenKappa,
  confusion,
  pairedDiff,
  passHatK,
  type Verdict,
  wilson,
} from "../../../src/features/evals/domain/stats.ts";

describe("wilson", () => {
  it("is null with no trials", () => {
    expect(wilson(0, 0)).toBeNull();
  });

  it("gives the 95% interval of 8 of 10", () => {
    const w = wilson(8, 10);
    expect(w?.low).toBeCloseTo(0.4902, 3);
    expect(w?.high).toBeCloseTo(0.9433, 3);
  });

  it("caps the interval at 1 for 10 of 10", () => {
    const w = wilson(10, 10);
    expect(w?.high).toBeCloseTo(1, 6);
    expect(w?.low).toBeCloseTo(0.7225, 3);
  });

  it("keeps 0 of 5 at the low edge", () => {
    const w = wilson(0, 5);
    expect(w?.low).toBeCloseTo(0, 6);
    expect(w?.high).toBeGreaterThan(0.3);
  });
});

describe("passHatK", () => {
  it("averages C(c,k) over C(n,k) per case", () => {
    expect(
      passHatK(
        [
          { n: 3, c: 3 },
          { n: 3, c: 1 },
        ],
        2,
      ),
    ).toBe(0.5);
  });

  it("is the mean of c over n for k = 1", () => {
    expect(
      passHatK(
        [
          { n: 4, c: 2 },
          { n: 2, c: 2 },
        ],
        1,
      ),
    ).toBeCloseTo(0.75, 9);
  });

  it("skips cases with fewer than k trials", () => {
    expect(
      passHatK(
        [
          { n: 1, c: 1 },
          { n: 3, c: 3 },
        ],
        2,
      ),
    ).toBe(1);
  });

  it("is null when no case has k trials", () => {
    expect(passHatK([{ n: 1, c: 1 }], 2)).toBeNull();
    expect(passHatK([], 1)).toBeNull();
  });
});

describe("confusion", () => {
  it("counts pass as the positive class and drops unknown pairs", () => {
    const row = (judge: Verdict, label: Verdict, times = 1) =>
      Array.from({ length: times }, () => ({ judge, label }));
    const c = confusion([
      ...row("pass", "pass", 3),
      ...row("fail", "pass"),
      ...row("fail", "fail", 2),
      ...row("pass", "fail", 2),
      ...row("unknown", "pass"),
    ]);
    expect(c).toMatchObject({ tp: 3, fn: 1, tn: 2, fp: 2 });
    expect(c.tpr).toBe(0.75);
    expect(c.tnr).toBe(0.5);
  });

  it("gives a null ratio when its denominator is 0", () => {
    const c = confusion([{ judge: "pass", label: "pass" }]);
    expect(c.tpr).toBe(1);
    expect(c.tnr).toBeNull();
  });
});

describe("cohenKappa", () => {
  const verdict = (c: string | undefined): Verdict =>
    c === "p" ? "pass" : "fail";
  const pairs = (a: string, b: string) =>
    [...a].map((x, i) => ({ a: verdict(x), b: verdict(b[i]) }));

  it("is 1 for perfect agreement", () => {
    expect(cohenKappa(pairs("ppff", "ppff"))).toBe(1);
  });

  it("is 0 for agreement by chance", () => {
    expect(cohenKappa(pairs("ppff", "pfpf"))).toBeCloseTo(0, 9);
  });

  it("is null with no pairs, and ignores unknown", () => {
    expect(cohenKappa([])).toBeNull();
    expect(cohenKappa([{ a: "unknown", b: "pass" }])).toBeNull();
  });
});

describe("pairedDiff", () => {
  it("gives the mean and an interval around it", () => {
    const d = pairedDiff([0, 0, 1, 1].map((before) => ({ before, after: 1 })));
    expect(d?.n).toBe(4);
    expect(d?.mean).toBe(0.5);
    expect(d?.low).toBeLessThan(0.5);
    expect(d?.high).toBeGreaterThan(0.5);
  });

  it("has no spread for one pair", () => {
    const d = pairedDiff([{ before: 0, after: 1 }]);
    expect(d).toEqual({ n: 1, mean: 1, low: 1, high: 1 });
  });

  it("is null with no pairs", () => {
    expect(pairedDiff([])).toBeNull();
  });
});

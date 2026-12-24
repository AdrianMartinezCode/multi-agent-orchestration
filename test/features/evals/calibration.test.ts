// Judge calibration against human labels on the dev split.
import { describe, expect, it } from "vitest";
import {
  type CalibrationPair,
  calibrate,
  MIN_DEV_LABELS,
  MIN_RATE,
} from "../../../src/features/evals/domain/calibration.ts";

type Verdict = "pass" | "fail" | "unknown";

/** `count` pairs with this judge verdict and human label. */
function pairs(
  count: number,
  judge: Verdict,
  label: "pass" | "fail",
  start = 0,
): CalibrationPair[] {
  return Array.from({ length: count }, (_, i) => ({
    taskId: `t_${judge}_${label}_${start + i}`,
    judge,
    label,
    by: "human",
  }));
}

describe("calibration limits", () => {
  it("asks for 20 dev labels and a rate of 0.8", () => {
    expect(MIN_DEV_LABELS).toBe(20);
    expect(MIN_RATE).toBe(0.8);
  });
});

describe("calibrate", () => {
  it("counts the confusion matrix and calibrates a good judge", () => {
    const c = calibrate([
      ...pairs(18, "pass", "pass"),
      ...pairs(2, "fail", "pass"),
      ...pairs(9, "fail", "fail"),
      ...pairs(1, "pass", "fail"),
    ]);
    expect(c.n).toBe(30);
    expect(c.tp).toBe(18);
    expect(c.fn).toBe(2);
    expect(c.tn).toBe(9);
    expect(c.fp).toBe(1);
    expect(c.unknown).toBe(0);
    expect(c.tpr).toBeCloseTo(0.9, 6);
    expect(c.tnr).toBeCloseTo(0.9, 6);
    expect(c.kappa).toBeCloseTo(0.78, 2);
    expect(c.calibrated).toBe(true);
    expect(c.reason).toBeNull();
  });

  it("is not calibrated with 19 labels even when they all agree", () => {
    const c = calibrate([
      ...pairs(10, "pass", "pass"),
      ...pairs(9, "fail", "fail"),
    ]);
    expect(c.n).toBe(19);
    expect(c.calibrated).toBe(false);
    expect(c.reason).toBe("n < 20");
  });

  it("has no TNR and no kappa when every label is pass", () => {
    const c = calibrate(pairs(25, "pass", "pass"));
    expect(c.tpr).toBe(1);
    expect(c.tnr).toBeNull();
    expect(c.kappa).toBeNull();
    expect(c.calibrated).toBe(false);
    expect(c.reason).toContain("TNR");
  });

  it("has a TNR of 0 when the judge passes everything", () => {
    const c = calibrate([
      ...pairs(10, "pass", "pass"),
      ...pairs(10, "pass", "fail"),
    ]);
    expect(c.n).toBe(20);
    expect(c.tnr).toBe(0);
    expect(c.calibrated).toBe(false);
    expect(c.reason).toContain("TNR");
  });

  it("names TPR first when the TPR is below 0.8", () => {
    const c = calibrate([
      ...pairs(12, "pass", "pass"),
      ...pairs(8, "fail", "pass"),
      ...pairs(10, "fail", "fail"),
    ]);
    expect(c.tpr).toBeCloseTo(0.6, 6);
    expect(c.calibrated).toBe(false);
    expect(c.reason).toContain("TPR");
  });

  it("checks TPR before TNR when both are below 0.8", () => {
    const c = calibrate([
      ...pairs(5, "pass", "pass"),
      ...pairs(5, "fail", "pass"),
      ...pairs(5, "fail", "fail"),
      ...pairs(5, "pass", "fail"),
    ]);
    expect(c.reason).toContain("TPR");
    expect(c.reason).not.toContain("TNR");
  });

  it("counts unknown verdicts apart from n", () => {
    const c = calibrate([
      ...pairs(10, "pass", "pass"),
      ...pairs(10, "fail", "fail"),
      ...pairs(3, "unknown", "pass"),
      ...pairs(2, "unknown", "fail"),
    ]);
    expect(c.n).toBe(20);
    expect(c.unknown).toBe(5);
    expect(c.tp + c.fn + c.tn + c.fp).toBe(20);
    expect(c.calibrated).toBe(true);
  });

  it("is empty and uncalibrated with no pairs", () => {
    const c = calibrate([]);
    expect(c.n).toBe(0);
    expect(c.tpr).toBeNull();
    expect(c.tnr).toBeNull();
    expect(c.kappa).toBeNull();
    expect(c.calibrated).toBe(false);
    expect(c.reason).toBe("n < 20");
  });

  it("passes exactly at n 20, TPR 0.8 and TNR 0.8", () => {
    const c = calibrate([
      ...pairs(8, "pass", "pass"),
      ...pairs(2, "fail", "pass"),
      ...pairs(8, "fail", "fail"),
      ...pairs(2, "pass", "fail"),
    ]);
    expect(c.n).toBe(20);
    expect(c.tpr).toBeCloseTo(0.8, 6);
    expect(c.tnr).toBeCloseTo(0.8, 6);
    expect(c.calibrated).toBe(true);
    expect(c.reason).toBeNull();
  });
});

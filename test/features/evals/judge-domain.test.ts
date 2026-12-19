// The judge's pure helpers: hashes, the dev/test split, verdict parsing, trimming.
import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  blobSha,
  type EvalItem,
  parseVerdict,
  resultHash,
  splitOf,
  type TrajectoryStep,
  trimItem,
} from "../../../src/features/evals/domain/judge.ts";

const sha1 = (data: Buffer): string =>
  createHash("sha1").update(data).digest("hex");
const sha256 = (text: string): string =>
  createHash("sha256").update(text).digest("hex");

describe("blobSha", () => {
  it("hashes hello as git does", () => {
    expect(blobSha("hello\n")).toBe("ce013625030ba8dba906f756967f9e9ca394464a");
  });

  it("hashes the empty text as the empty blob", () => {
    expect(blobSha("")).toBe("e69de29bb2d1d6434b8b29ae775ad8c2e48c5391");
  });

  it("hashes a multi-byte text over its UTF-8 bytes", () => {
    const text = "héllo\n";
    const body = Buffer.from(text, "utf8");
    const expected = sha1(
      Buffer.concat([Buffer.from(`blob ${body.length}\0`, "utf8"), body]),
    );
    expect(body.length).toBe(7);
    expect(blobSha(text)).toBe(expected);
  });
});

describe("resultHash", () => {
  it("is the first 16 hex chars of the sha256 of the text", () => {
    const h = resultHash("the answer");
    expect(h).toMatch(/^[0-9a-f]{16}$/);
    expect(h).toBe(sha256("the answer").slice(0, 16));
  });

  it("treats a null result as the empty text", () => {
    expect(resultHash(null)).toBe(resultHash(""));
  });
});

describe("parseVerdict", () => {
  it("reads a json fence with prose around it", () => {
    const raw =
      'Here is my verdict.\n```json\n{"reasoning":"r","verdict":"fail"}\n```\nHope that helps.';
    expect(parseVerdict(raw)).toEqual({
      verdict: "fail",
      reasoning: "r",
      malformed: false,
    });
  });

  it("reads bare JSON", () => {
    expect(parseVerdict('{"verdict":"pass","reasoning":"ok"}')).toEqual({
      verdict: "pass",
      reasoning: "ok",
      malformed: false,
    });
  });

  it("reads a non-fenced object with text before and after", () => {
    const out = parseVerdict(
      'After reading it: {"reasoning":"fine","verdict":"pass"} and that is all.',
    );
    expect(out).toEqual({
      verdict: "pass",
      reasoning: "fine",
      malformed: false,
    });
  });

  it("skips an earlier object without a verdict and picks the real one", () => {
    const out = parseVerdict(
      'Context {"note":"x"} then {"reasoning":"real","verdict":"fail"}',
    );
    expect(out).toEqual({
      verdict: "fail",
      reasoning: "real",
      malformed: false,
    });
  });

  it("gives an empty reasoning when the JSON has none", () => {
    expect(parseVerdict('{"verdict":"pass"}')).toEqual({
      verdict: "pass",
      reasoning: "",
      malformed: false,
    });
  });

  it("calls a bare PASS malformed, with the raw text as reasoning", () => {
    expect(parseVerdict("PASS")).toEqual({
      verdict: "unknown",
      reasoning: "PASS",
      malformed: true,
    });
  });

  it("cuts the reasoning of a malformed answer to 2000 chars", () => {
    const raw = "x".repeat(5000);
    const out = parseVerdict(raw);
    expect(out.malformed).toBe(true);
    expect(out.verdict).toBe("unknown");
    expect(out.reasoning).toBe(raw.slice(0, 2000));
    expect(out.reasoning).toHaveLength(2000);
  });

  it("calls a verdict outside pass, fail and unknown malformed", () => {
    const out = parseVerdict('{"verdict":"maybe"}');
    expect(out.verdict).toBe("unknown");
    expect(out.malformed).toBe(true);
  });

  it("calls invalid JSON malformed", () => {
    const out = parseVerdict('{"verdict": "pass", }');
    expect(out.verdict).toBe("unknown");
    expect(out.malformed).toBe(true);
  });

  it("calls JSON without a verdict malformed", () => {
    const out = parseVerdict('{"reasoning":"no verdict here"}');
    expect(out.verdict).toBe("unknown");
    expect(out.malformed).toBe(true);
  });

  it("accepts an explicit unknown verdict as well formed", () => {
    expect(parseVerdict('{"reasoning":"x","verdict":"unknown"}')).toEqual({
      verdict: "unknown",
      reasoning: "x",
      malformed: false,
    });
  });

  it("lowercases an uppercase verdict inside valid JSON", () => {
    const out = parseVerdict('{"verdict":"PASS","reasoning":"r"}');
    expect(out.verdict).toBe("pass");
    expect(out.malformed).toBe(false);
  });
});

describe("splitOf", () => {
  const ids = Array.from({ length: 10_000 }, (_, i) => `t_${i}`);

  it("spreads task ids 15/40/45 over train, dev and test", () => {
    const count = { train: 0, dev: 0, test: 0 };
    for (const id of ids) count[splitOf(id)]++;
    expect(Math.abs(count.train / ids.length - 0.15)).toBeLessThanOrEqual(0.02);
    expect(Math.abs(count.dev / ids.length - 0.4)).toBeLessThanOrEqual(0.02);
    expect(Math.abs(count.test / ids.length - 0.45)).toBeLessThanOrEqual(0.02);
  });

  it("gives the same split to the same id every time", () => {
    for (const id of ids.slice(0, 200)) {
      expect(splitOf(id)).toBe(splitOf(id));
    }
  });

  it("derives the split from the first 4 bytes of the sha256, mod 100", () => {
    const id = "t_fixed_example";
    const n = createHash("sha256").update(id).digest().readUInt32BE(0) % 100;
    const expected = n < 15 ? "train" : n < 55 ? "dev" : "test";
    expect(splitOf(id)).toBe(expected);
  });
});

describe("trimItem", () => {
  const RUBRIC = { name: "overall", sha: "abc123", text: "the rubric text" };

  const item = (over: Partial<EvalItem> = {}): EvalItem => ({
    taskId: "t_1",
    agent: "writer",
    input: "ask",
    result: "answer",
    trajectory: [],
    rubric: RUBRIC,
    ...over,
  });

  const bigItem = (): EvalItem =>
    item({
      input: "i".repeat(20_000),
      result: "r".repeat(50_000),
      trajectory: Array.from({ length: 400 }, (_, i): TrajectoryStep => {
        const step: TrajectoryStep = {
          tool: `tool${i}`,
          args: `${i}:`.padEnd(500, "a"),
          decision: i % 2 === 0 ? "allow" : "deny",
        };
        if (i % 3 === 0) step.rule = `rule-${i}`;
        return step;
      }),
    });

  /** What a step must look like after trimming: same fields, args cut to 200 chars with a note. */
  const expectCapped = (
    got: TrajectoryStep | undefined,
    was: TrajectoryStep,
  ) => {
    expect({ ...got, args: "" }).toEqual({ ...was, args: "" });
    expect(got?.args.length).toBeLessThanOrEqual(200);
    expect(got?.args).toContain("chars cut");
    expect(got?.args.startsWith(was.args.slice(0, 20))).toBe(true);
    expect(got?.args.endsWith("aaaa")).toBe(true);
  };

  it("keeps a big item within 24000 chars when serialised", () => {
    const trimmed = trimItem(bigItem());
    expect(JSON.stringify(trimmed).length).toBeLessThanOrEqual(24000);
  });

  it("keeps the first 5 steps, with args capped to 200 chars", () => {
    const original = bigItem();
    const trimmed = trimItem(original);
    for (const [i, was] of original.trajectory.slice(0, 5).entries()) {
      expectCapped(trimmed.trajectory[i], was);
    }
  });

  it("keeps the last step, with args capped", () => {
    const original = bigItem();
    const trimmed = trimItem(original);
    expectCapped(
      trimmed.trajectory.at(-1),
      original.trajectory[399] as TrajectoryStep,
    );
  });

  it("puts exactly one cut marker between the head and the tail", () => {
    const trimmed = trimItem(bigItem());
    const marks = trimmed.trajectory.filter((s) => s.tool === "[cut]");
    expect(marks).toHaveLength(1);
    expect(marks[0]?.args).toContain("steps cut");
    expect(marks[0]?.decision).toBe("allow");
    const at = trimmed.trajectory.findIndex((s) => s.tool === "[cut]");
    expect(at).toBeGreaterThanOrEqual(5);
    expect(at).toBeLessThan(trimmed.trajectory.length - 1);
  });

  it("states in the marker how many steps were dropped", () => {
    const trimmed = trimItem(bigItem());
    const kept = trimmed.trajectory.length - 1;
    const mark = trimmed.trajectory.find((s) => s.tool === "[cut]");
    expect(mark?.args).toBe(`[…${400 - kept} steps cut…]`);
  });

  it("caps input and result at 6000 chars with a chars-cut note", () => {
    const trimmed = trimItem(bigItem());
    expect(trimmed.result.length).toBeLessThanOrEqual(6000);
    expect(trimmed.input.length).toBeLessThanOrEqual(6000);
    expect(trimmed.result).toContain("chars cut");
    expect(trimmed.input).toContain("chars cut");
    expect(trimmed.result.startsWith("rrr")).toBe(true);
    expect(trimmed.result.endsWith("rrr")).toBe(true);
  });

  it("keeps the order of the steps it keeps", () => {
    const trimmed = trimItem(bigItem());
    const nums = trimmed.trajectory
      .filter((s) => s.tool !== "[cut]")
      .map((s) => Number(s.tool.replace("tool", "")));
    expect(nums).toEqual([...nums].sort((a, b) => a - b));
  });

  it("leaves the rubric untouched", () => {
    expect(trimItem(bigItem()).rubric).toEqual(RUBRIC);
  });

  it("returns a small item equal to the input", () => {
    const small = item({
      trajectory: [{ tool: "Read", args: "a.txt", decision: "allow" }],
    });
    expect(trimItem(small)).toEqual(small);
  });

  it("leaves a step with 150 chars of args unchanged", () => {
    const step: TrajectoryStep = {
      tool: "Bash",
      args: "z".repeat(150),
      decision: "ask",
      rule: "r1",
    };
    const trimmed = trimItem(item({ trajectory: [step] }));
    expect(trimmed.trajectory).toEqual([step]);
  });
});

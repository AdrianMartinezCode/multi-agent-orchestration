// The judge's pure helpers: hashes, the dev/test split, verdict parsing, trimming.
import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import {
  blobSha,
  type EvalItem,
  judgeInput,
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

  it("keeps 6000 chars of input and result and 200 of args whole by default, and cuts one more", () => {
    const step = (n: number): TrajectoryStep => ({
      tool: "Bash",
      args: "z".repeat(n),
      decision: "allow",
    });
    const whole = item({
      input: "i".repeat(6000),
      result: "r".repeat(6000),
      trajectory: [step(200)],
    });
    expect(trimItem(whole)).toEqual(whole);
    const over = trimItem(
      item({
        input: "i".repeat(6001),
        result: "r".repeat(6001),
        trajectory: [step(201)],
      }),
    );
    expect(over.input).toContain("chars cut");
    expect(over.result).toContain("chars cut");
    expect(over.trajectory[0]?.args).toContain("chars cut");
  });
});

describe("judgeInput", () => {
  const item = (over: Partial<EvalItem> = {}): EvalItem => ({
    taskId: "t_1",
    agent: "writer",
    input: "ask",
    result: "answer",
    trajectory: [],
    rubric: { name: "overall", sha: "abc123", text: "the rubric text" },
    ...over,
  });

  /** The serialised item of a judge task's input, and the item read back. */
  const json = (of: EvalItem): string => {
    const input = judgeInput(of);
    return input.slice(input.indexOf("{"));
  };
  const read = (of: EvalItem): EvalItem => JSON.parse(json(of));

  const steps = (n: number, argsLength: number): TrajectoryStep[] =>
    Array.from({ length: n }, (_, i) => ({
      tool: `tool${i}`,
      args: `${i}:`.padEnd(argsLength, "a"),
      decision: "allow",
    }));

  it("keeps an input and a result of 40000 chars whole", () => {
    const whole = item({
      input: "i".repeat(40_000),
      result: "r".repeat(40_000),
    });
    expect(read(whole)).toEqual(whole);
  });

  it("cuts an input and a result over 40000 chars to 40000, with the cut mark in the middle", () => {
    // 40001 chars each: a head of "a", a tail of "z".
    const long = `${"a".repeat(20_001)}${"z".repeat(20_000)}`;
    const got = read(item({ input: long, result: long }));
    for (const text of [got.input, got.result]) {
      expect(text.length).toBeLessThanOrEqual(40_000);
      expect(text.length).toBeGreaterThan(39_900);
      const at = text.indexOf("chars cut");
      expect(at).toBeGreaterThan(19_900);
      expect(at).toBeLessThan(20_100);
      expect(text.startsWith("aaa")).toBe(true);
      expect(text.endsWith("zzz")).toBe(true);
    }
  });

  it("keeps a step's args of 1000 chars whole and cuts longer ones to 1000", () => {
    const got = read(
      item({ trajectory: [...steps(1, 1000), ...steps(1, 1001)] }),
    );
    expect(got.trajectory[0]).toEqual(steps(1, 1000)[0]);
    const cut = got.trajectory[1]?.args ?? "";
    expect(cut.length).toBeLessThanOrEqual(1000);
    expect(cut.length).toBeGreaterThan(900);
    expect(cut).toContain("chars cut");
  });

  it("keeps every step of a long item under 160000 serialised chars", () => {
    // About 105000 chars serialised.
    const long = item({ trajectory: steps(100, 1000) });
    expect(read(long)).toEqual(long);
  });

  it("drops the steps of an item beyond 160000 serialised chars behind a [cut] step", () => {
    const long = item({ trajectory: steps(400, 1000) });
    const text = json(long);
    expect(text.length).toBeLessThanOrEqual(160_000);
    // Full up to one step of the cap.
    expect(text.length).toBeGreaterThan(158_000);
    const got = read(long);
    expect(got.trajectory.slice(0, 5)).toEqual(long.trajectory.slice(0, 5));
    expect(got.trajectory.at(-1)).toEqual(long.trajectory.at(-1));
    const marks = got.trajectory.filter((s) => s.tool === "[cut]");
    expect(marks).toHaveLength(1);
    expect(marks[0]?.args).toBe(
      `[…${400 - (got.trajectory.length - 1)} steps cut…]`,
    );
  });

  it("keeps the middle of a spec of 30000 chars", () => {
    const spec = `${"a".repeat(15_000)}THE MIDDLE OF THE SPEC${"z".repeat(15_000)}`;
    expect(judgeInput(item({ input: spec }))).toContain(
      "THE MIDDLE OF THE SPEC",
    );
  });
});

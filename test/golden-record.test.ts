import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { goldenFiles } from "../scripts/golden-record.ts";
import { golden } from "./features/golden.ts";

afterEach(() => vi.unstubAllEnvs());

describe("goldenFiles", () => {
  it("throws the usage when no file is named", () => {
    expect(() => goldenFiles([])).toThrow(/^usage: pnpm golden:record /);
  });

  it("returns the golden test files it is given", () => {
    const file = "test/features/feedback-golden.test.ts";
    expect(goldenFiles([file])).toEqual([file]);
  });

  it("rejects a path that does not exist", () => {
    expect(() => goldenFiles(["test/features/nope-golden.test.ts"])).toThrow(
      "test/features/nope-golden.test.ts is not a golden test file",
    );
  });

  it("rejects a file that is not a golden test", () => {
    expect(() => goldenFiles(["test/gate.test.ts"])).toThrow(
      "test/gate.test.ts is not a golden test file",
    );
  });
});

describe("golden() when recording", () => {
  it("leaves the file byte-identical when only the key order differs", () => {
    const dir = mkdtempSync(join(tmpdir(), "golden-"));
    try {
      const file = join(dir, "x-golden.json");
      const saved = `${JSON.stringify({ k: { a: 1, b: 2 } }, null, 2)}\n`;
      writeFileSync(file, saved);
      vi.stubEnv("GOLDEN_RECORD", "1");
      golden(file)("k", { b: 2, a: 1 });
      expect(readFileSync(file, "utf8")).toBe(saved);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  it("writes a key whose value changed", () => {
    const dir = mkdtempSync(join(tmpdir(), "golden-"));
    try {
      const file = join(dir, "x-golden.json");
      writeFileSync(file, `${JSON.stringify({ k: { a: 1 } }, null, 2)}\n`);
      vi.stubEnv("GOLDEN_RECORD", "1");
      golden(file)("k", { a: 2 });
      expect(JSON.parse(readFileSync(file, "utf8"))).toEqual({ k: { a: 2 } });
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });
});

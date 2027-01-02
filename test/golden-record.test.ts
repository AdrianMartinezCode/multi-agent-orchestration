import {
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { goldenFiles } from "../scripts/golden-record.ts";
import { AGENTS } from "./definitions.ts";
import { golden } from "./features/golden.ts";
import { prolog } from "./prolog.ts";
import { loadSpecs } from "./support/definitions.ts";

afterEach(() => vi.unstubAllEnvs());

const ROOT = join(import.meta.dirname, "..");
const read = (file: string) => readFileSync(join(ROOT, file), "utf8");

describe("pnpm inventory:record", () => {
  it("is a package.json script that runs scripts/inventory-record.ts", () => {
    const { scripts } = JSON.parse(read("package.json"));
    expect(scripts["inventory:record"]).toEqual(
      expect.stringContaining("scripts/inventory-record.ts"),
    );
    expect(existsSync(join(ROOT, "scripts/inventory-record.ts"))).toBe(true);
  });

  it("is allowed to the builder by the gate", async () => {
    const agentsDir = AGENTS;
    const spec = loadSpecs(agentsDir).find((s) => s.id === "builder");
    if (!spec) throw new Error("no builder");
    const command = "pnpm inventory:record";
    const r = await prolog(agentsDir).gate.decide({
      agent: "builder",
      spec,
      action: { kind: "tool", tool: "Bash", input: { command } },
      workdir: "/srv/app/data/worktrees/w",
      thread: { id: "task:t_1", hops: 0, turns: 0 },
    });
    expect(r.decision).toBe("allow");
  });

  it("is named in the header of the inventory test", () => {
    const header = read("test/rules-inventory.test.ts").split("\nimport ")[0];
    expect(header).toContain("pnpm inventory:record");
  });

  it("is named in the rules and approvals guide", () => {
    expect(read("docs/guides/rules-and-approvals.md")).toContain(
      "pnpm inventory:record",
    );
  });
});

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

describe("golden().part and .names", () => {
  const withFile = (saved: unknown, run: (file: string) => void) => {
    const dir = mkdtempSync(join(tmpdir(), "golden-"));
    try {
      const file = join(dir, "x-golden.json");
      writeFileSync(file, `${JSON.stringify(saved, null, 2)}\n`);
      run(file);
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  };
  const SAVED = { k: { a: "x", b: "y", c: "z" } };

  it("compares a part with its part of the entry, whatever the other parts", () => {
    withFile(SAVED, (file) => {
      const check = golden(file);
      check.part("k", { a: "x", b: "y" });
      check.part("k", { c: "z" });
    });
  });

  it("fails a part whose answer, or whose case, the entry does not have", () => {
    withFile(SAVED, (file) => {
      const check = golden(file);
      expect(() => check.part("k", { a: "x", b: "no" })).toThrow(/b: 'no'/);
      expect(() => check.part("k", { a: "x", d: "w" })).toThrow(/d: 'w'/);
      expect(() => check.part("other", { a: "x" })).toThrow(/no "other"/);
    });
  });

  it("fails when the entry has a case that is not asked, or lacks one that is", () => {
    withFile(SAVED, (file) => {
      const check = golden(file);
      check.names("k", ["a", "b", "c"]);
      expect(() => check.names("k", ["a", "b"])).toThrow(/extra: \[ 'c' \]/);
      expect(() => check.names("k", ["a", "b", "c", "d"])).toThrow(
        /missing: \[ 'd' \]/,
      );
    });
  });

  it("records parts one by one and the names drop what is not asked", () => {
    withFile({ k: { a: "x", gone: "q" } }, (file) => {
      vi.stubEnv("GOLDEN_RECORD", "1");
      const check = golden(file);
      check.part("k", { b: "y" });
      check.part("k", { a: "x2" });
      check.names("k", ["a", "b"]);
      expect(JSON.parse(readFileSync(file, "utf8"))).toEqual({
        k: { a: "x2", b: "y" },
      });
    });
  });

  it("leaves the file byte-identical when recording what is saved", () => {
    withFile(SAVED, (file) => {
      const before = readFileSync(file, "utf8");
      vi.stubEnv("GOLDEN_RECORD", "1");
      const check = golden(file);
      check.part("k", { b: "y", a: "x" });
      check.part("k", { c: "z" });
      check.names("k", ["a", "b", "c"]);
      expect(readFileSync(file, "utf8")).toBe(before);
    });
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

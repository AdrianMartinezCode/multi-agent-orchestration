// The guard of test/setup-no-agy.ts: no test can reach the real `agy`.
import { existsSync } from "node:fs";
import { delimiter, join } from "node:path";
import { describe, expect, it } from "vitest";
import { runProcess } from "../src/adapters/headless/process.ts";

const STUB = join(import.meta.dirname, "fixtures", "no-agy", "agy");

describe("the agy guard", () => {
  it("resolves a plain agy to a stub that fails", async () => {
    // Asserted before anything runs: a broken guard must not start agy.
    const found = (process.env.PATH ?? "")
      .split(delimiter)
      .map((dir) => join(dir, "agy"))
      .find((path) => existsSync(path));
    expect(found).toBe(STUB);

    const exit = await runProcess({
      bin: "agy",
      args: [],
      cwd: import.meta.dirname,
      env: process.env,
      input: "",
      timeoutMs: 5000,
      onLine: () => {},
    });
    expect(exit.code).toBe(97);
    expect(exit.stderr).toContain("must never run in a test");
  });
});

import { describe, expect, it } from "vitest";
import {
  runProcess,
  stopAllProcesses,
} from "../src/adapters/headless/process.ts";

describe("runProcess", () => {
  it("stopAllProcesses ends every child still running", async () => {
    const run = runProcess({
      bin: process.execPath,
      args: ["-e", "setTimeout(() => {}, 10000)"],
      cwd: process.cwd(),
      env: process.env,
      input: "",
      timeoutMs: 20000,
      onLine: () => {},
    });
    await new Promise((r) => setTimeout(r, 100));
    expect(stopAllProcesses()).toBe(1);
    const exit = await run;
    expect(exit.code).toBeNull();
    expect(stopAllProcesses()).toBe(0);
  });
});

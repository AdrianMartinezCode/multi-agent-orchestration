// Which failed `agy` runs a retry cannot help
// (docs/plan/antigravity-cli/spec.md, "System prompt, budgets, errors").
import { type ProcessExit, runProcess } from "../headless/process.ts";
import type { AgyResult } from "./turn-stream.ts";

const STATUS_TIMEOUT_MS = 10_000;
/** agy's own text for a spent quota was never seen; these are the usual ones. */
const QUOTA = /quota|rate.?limit|resource.?exhausted|\b429\b/i;

/**
 * The error that ends the message for good: one attempt. Undefined keeps the
 * usual attempts, also when we stopped the run (timeout, cancel).
 */
export async function diagnose(run: {
  bin: string;
  cwd: string;
  env: NodeJS.ProcessEnv;
  exit: ProcessExit;
  result: AgyResult | undefined;
  sawInit: boolean;
  /** Why the run cannot commit. */
  error: string;
  signal?: AbortSignal;
}): Promise<string | undefined> {
  const { bin, exit, result, error } = run;
  if (exit.stopped) return undefined;
  if (exit.error?.endsWith("ENOENT")) {
    return `agy was not found (${bin}): install it and sign in with agy login`;
  }
  const reported = result && !result.success ? result : undefined;
  if (!run.sawInit && /invalid model selection/i.test(reported?.error ?? "")) {
    return `agy does not know the agent's model: ${error}`;
  }
  const said = [exit.stderr, reported?.status, reported?.error].join("\n");
  if (QUOTA.test(said)) {
    const detail = reported?.error || exit.stderr.split("\n").at(-1);
    return `agy quota or rate limit reached: ${detail}`;
  }
  const status = await runProcess({
    bin,
    args: ["login", "--status"],
    cwd: run.cwd,
    env: run.env,
    input: "",
    timeoutMs: STATUS_TIMEOUT_MS,
    ...(run.signal && { signal: run.signal }),
    onLine: () => {},
  });
  // A check that could not run says nothing about the sign-in.
  if (status.stopped || status.error || status.code === 0) return undefined;
  return `agy is signed out: run agy login, then send the message again (${error})`;
}

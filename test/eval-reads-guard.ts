// Which files of this repo a test file reads that a short check can change: a
// landing of eval cases runs only the tests of `LANDING_TESTS` (ADR 0201), and
// `pnpm check:docs` only those of `DOCS_TESTS` (ADR 0211), so every reader must
// be in its list. `setup-eval-reads.ts` feeds the sets. Only content reads
// count: the spec cache lists and stats every agent folder, which no landed
// file can break.
import { relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";
import { isDocsFile } from "../scripts/lib/docs-only.ts";
import { DOCS_TESTS } from "../scripts/lib/docs-tests.ts";
import { LANDING_TESTS } from "../src/features/evals/domain/model/landing-tests.ts";

const EVAL_FILE =
  /^agentbus\/(?:(?:agents|teams)\/[^/]+\/evals|evals\/(?:fixtures|rubrics))\/./;

/** On the global object: a reused worker loads this module once per test file. */
const shared = globalThis as {
  evalReads?: Set<string>;
  docsReads?: Set<string>;
};
shared.evalReads ??= new Set();
shared.docsReads ??= new Set();
export const evalReads = shared.evalReads;
export const docsReads = shared.docsReads;

function below(root: string, path: unknown): string | undefined {
  if (typeof path !== "string" && !(path instanceof URL)) return;
  const file = typeof path === "string" ? path : fileURLToPath(path);
  return relative(root, resolve(file)).split(sep).join("/");
}

export function evalFile(root: string, path: unknown): string | undefined {
  const file = below(root, path);
  return file !== undefined && EVAL_FILE.test(file) ? file : undefined;
}

export function docsFile(root: string, path: unknown): string | undefined {
  const file = below(root, path);
  if (file === undefined) return;
  return isDocsFile(file) || file === "package.json" ? file : undefined;
}

/**
 * Whether the read of this stack is a library's own: the first frame past the
 * setup file is in `node_modules` or Node. Such reads of `package.json` are not
 * the test's.
 */
export function fromLibrary(stack: string): boolean {
  const caller = stack
    .split("\n")
    .slice(1)
    .find((frame) => !frame.includes("setup-eval-reads.ts"));
  return /\/node_modules\/|node:/.test(caller ?? "");
}

export const recordedEvalReads = (): ReadonlySet<string> => evalReads;
export const recordedDocsReads = (): ReadonlySet<string> => docsReads;

function missing(
  tests: readonly string[],
  testFile: string,
  reads: Iterable<string>,
): string | undefined {
  const [first] = reads;
  const listed = tests.some(
    (t) => testFile === t || testFile.startsWith(`${t}/`),
  );
  return listed ? undefined : first;
}

/** Why `testFile` must be added to the list, or undefined when it need not. */
export function unlisted(
  testFile: string,
  reads: Iterable<string>,
): string | undefined {
  const read = missing(LANDING_TESTS, testFile, reads);
  if (read === undefined) return;
  return `${testFile} reads ${read}, but a landing of eval cases does not run it: add it to src/features/evals/domain/model/landing-tests.ts (ADR 0201)`;
}

/** As `unlisted`, for the docs-only files and `pnpm check:docs`. */
export function unlistedDocs(
  testFile: string,
  reads: Iterable<string>,
): string | undefined {
  const read = missing(DOCS_TESTS, testFile, reads);
  if (read === undefined) return;
  return `${testFile} reads ${read}, but pnpm check:docs does not run it: add it to scripts/lib/docs-tests.ts (ADR 0211)`;
}

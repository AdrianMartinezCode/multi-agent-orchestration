// Another process that holds the write lock of a database, for tests about SQLITE_BUSY.
import { type ChildProcess, spawn } from "node:child_process";

const SCRIPT = `
const db = new (require("better-sqlite3"))(process.argv[1]);
db.exec("BEGIN IMMEDIATE");
console.log("locked");
setTimeout(() => { db.exec("COMMIT"); db.close(); }, Number(process.argv[2]));
`;

/** Resolves once the lock is held; `released` resolves when the process let it go. */
export async function holdWriteLock(
  db: string,
  ms: number,
): Promise<{ released: Promise<void> }> {
  const child = spawn(process.execPath, ["-e", SCRIPT, db, String(ms)], {
    stdio: ["ignore", "pipe", "inherit"],
  });
  const released = exited(child).then(() => {});
  await new Promise<void>((resolve, reject) => {
    child.stdout.once("data", () => resolve());
    child.once("exit", (code) => reject(new Error(`lock holder: ${code}`)));
  });
  return { released };
}

/** The exit code of a child, or its signal. */
export const exited = (child: ChildProcess) =>
  new Promise<number | string | null>((resolve) => {
    child.once("exit", (code, signal) => resolve(code ?? signal));
  });

// Reads the human's shared preferences (`user/USER.md`) and an agent's own
// voice (`agents/<id>/SOUL.md`) on every load (ADR 0097). The text rules are in
// core/domain/prompt-files.ts.
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";
import {
  cutUser,
  promptText,
  USER_FILE,
} from "../../core/domain/prompt-files.ts";

function readText(file: string): string {
  return existsSync(file) ? promptText(readFileSync(file, "utf8")) : "";
}

/** `user/USER.md` under `root`, cut to `USER_MAX_CHARS` with a line saying so. */
export function readUser(root: string): string {
  return cutUser(readText(join(root, USER_FILE)));
}

/** The agent's `SOUL.md`, or "". */
export const readSoul = (agentDir: string): string =>
  readText(join(agentDir, "SOUL.md"));

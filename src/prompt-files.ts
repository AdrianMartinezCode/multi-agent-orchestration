// The human's shared preferences (`user/USER.md`) and an agent's own voice
// (`agents/<id>/SOUL.md`), read on every load and put into the system
// message after the role (ADR 0097). Agents never write either file.
import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

/** Most characters of `user/USER.md` that reach a prompt. */
export const USER_MAX_CHARS = 4000;

/** The project's user file, relative to the folder that holds `agents/`. */
export const USER_FILE = join("user", "USER.md");

/**
 * A prompt file's text without HTML comments, or "" when nothing but
 * headings and blank lines is left (a template not filled in yet).
 */
export function promptText(raw: string): string {
  const text = raw.replace(/<!--[\s\S]*?-->/g, "").trim();
  const content = text
    .split("\n")
    .some((line) => line.trim() !== "" && !line.trimStart().startsWith("#"));
  return content ? text : "";
}

function readText(file: string): string {
  return existsSync(file) ? promptText(readFileSync(file, "utf8")) : "";
}

/** `user/USER.md` under `root`, cut to `USER_MAX_CHARS` with a line saying so. */
export function readUser(root: string): string {
  const text = readText(join(root, USER_FILE));
  if (text.length <= USER_MAX_CHARS) return text;
  return `${text.slice(0, USER_MAX_CHARS).trimEnd()}\n[…cut: ${USER_FILE} is over ${USER_MAX_CHARS.toLocaleString("en-US")} characters; the rest is not shown]`;
}

/** The agent's `SOUL.md`, or "". */
export const readSoul = (agentDir: string): string =>
  readText(join(agentDir, "SOUL.md"));

/** The Soul and The human sections, in that order; empty ones left out. */
export function promptFileSections(soul = "", user = ""): string[] {
  const parts: string[] = [];
  if (soul) {
    parts.push(
      [
        "## Soul",
        "Your voice and stance. Follow it unless your role above or the gate says otherwise.",
        "",
        soul,
      ].join("\n"),
    );
  }
  if (user) {
    parts.push(
      [
        "## The human",
        "Standing preferences of the human you work for, from `user/USER.md`. Follow them unless your role above or the gate says otherwise. You cannot change this file: when you learn a lasting preference, propose the exact line to the human with the ask_human tool.",
        "",
        user,
      ].join("\n"),
    );
  }
  return parts;
}

// The human's shared preferences (`user/USER.md`) and an agent's own voice
// (`agents/<id>/SOUL.md`) as they reach the system message after the role
// (ADR 0097). Agents never write either file. The files are read in
// adapters/definitions/prompt-files.ts.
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

/** The user file's text cut to `USER_MAX_CHARS` with a line saying so. */
export function cutUser(text: string): string {
  if (text.length <= USER_MAX_CHARS) return text;
  return `${text.slice(0, USER_MAX_CHARS).trimEnd()}\n[…cut: ${USER_FILE} is over ${USER_MAX_CHARS.toLocaleString("en-US")} characters; the rest is not shown]`;
}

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

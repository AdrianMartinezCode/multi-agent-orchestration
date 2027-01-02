// The check of a skill before it is stored: every problem at once
// (docs/plan/skill-store/s1-store.md, "Checks on a write"). What a file and its
// path may be is in `skill-check-files.ts`. Whether the scope is well formed is
// not checked here.

import { secretIn } from "../../../../core/worktree/domain/model/push-scan.ts";
import { fileProblems } from "./skill-check-files.ts";
import {
  type CheckedSkill,
  type OtherSkill,
  problemAt,
  type SkillProblem,
  warningAt,
} from "./skill-check-problem.ts";
import { isSkillName } from "./skill-ref.ts";
import { scopesClash } from "./skill-scope.ts";
import { LIKENESS_LIMIT, likeness } from "./skill-similarity.ts";

export type {
  CheckedSkill,
  OtherSkill,
  SkillProblem,
} from "./skill-check-problem.ts";

const MAIN = "SKILL.md";
const MAIN_BYTES = 64 * 1024;
const MAIN_LINES = 500;
const DESCRIPTION_MAX = 1024;

// `allowed-tools`, `hooks`, `model`, `context` and `agent` change what runs, so
// they are not here, and neither is a key nobody has looked at.
const FRONTMATTER_KEYS = new Set([
  "name",
  "description",
  "license",
  "compatibility",
  "metadata",
  "version",
  "argument-hint",
  "user-invocable",
]);

// What Claude runs while it loads a skill: a ```! block, or !`command`. A `!`
// after a word or a backtick, as in the code span `!`, runs nothing.
const LOAD_SHELL = /```!|(?<![\w`])!`[^`]+`/;

// Our YAML parser ends a line, and so a comment, only at `\n`. Another may end it
// at a lone `\r` and read a key that was not checked.
const LONE_CR = /\r(?!\n)/;

export function checkSkill(
  skill: CheckedSkill,
  others: readonly OtherSkill[],
): readonly SkillProblem[] {
  const main = skill.files.find((file) => file.path === MAIN);
  return [
    ...(isSkillName(skill.name)
      ? []
      : [
          problemAt(
            "name",
            "The name must be lowercase letters, digits and single hyphens, at most 64.",
          ),
        ]),
    ...scopeProblems(skill, others),
    ...(main
      ? mainProblems(main.text)
      : [problemAt(MAIN, `The skill has no ${MAIN}.`)]),
    ...frontmatterProblems(skill, others, main?.text ?? ""),
    ...fileProblems(skill.files),
  ];
}

function scopeProblems(
  skill: CheckedSkill,
  others: readonly OtherSkill[],
): SkillProblem[] {
  const clash = others.some(
    (other) =>
      other.name === skill.name && scopesClash(skill.scope, other.scope),
  );
  return clash
    ? [
        problemAt(
          "scope",
          "A global skill and a project skill may not have the same name.",
        ),
      ]
    : [];
}

/** The text after the frontmatter block, or all of it when it has none. */
function bodyOf(text: string): string {
  const lines = text.split(/\r?\n/);
  const end =
    lines[0]?.trim() === "---"
      ? lines.findIndex((line, i) => i > 0 && line.trim() === "---")
      : -1;
  return lines
    .slice(end + 1)
    .join("\n")
    .trim();
}

function mainProblems(text: string): SkillProblem[] {
  const found: SkillProblem[] = [];
  const error = (problem: string) => found.push(problemAt(MAIN, problem));
  if (bodyOf(text) === "") error(`${MAIN} has no body.`);
  if (new TextEncoder().encode(text).length > MAIN_BYTES) {
    error(`${MAIN} is over 64 KB.`);
  }
  if (LOAD_SHELL.test(text)) {
    error(`${MAIN} holds shell that runs when the skill loads.`);
  }
  if (LONE_CR.test(text)) {
    error(
      `${MAIN} has a carriage return with no line feed after it; end lines with LF or CRLF.`,
    );
  }
  if (text.replace(/\n$/, "").split("\n").length > MAIN_LINES) {
    found.push(warningAt(MAIN, `${MAIN} is over ${MAIN_LINES} lines.`));
  }
  return found;
}

/** What the frontmatter says: the name, the description and the keys. */
function frontmatterProblems(
  skill: CheckedSkill,
  others: readonly OtherSkill[],
  mainText: string,
): SkillProblem[] {
  const { frontmatter } = skill;
  if ("problem" in frontmatter) {
    // A parser quotes the lines it fails on, and may cut a secret short.
    const secret = secretIn([mainText, frontmatter.problem]) !== null;
    const why = secret ? "" : `: ${frontmatter.problem}`;
    return [problemAt(MAIN, `The frontmatter cannot be read${why}`)];
  }
  const { data } = frontmatter;
  if (typeof data !== "object" || data === null || Array.isArray(data)) {
    return [problemAt(MAIN, "The frontmatter is not a map of keys.")];
  }
  const fields = data as Readonly<Record<string, unknown>>;
  const found: SkillProblem[] = [];
  if (fields["name"] !== skill.name) {
    found.push(
      problemAt("name", `\`name\` in ${MAIN} is not the skill's name.`),
    );
  }
  found.push(...descriptionProblems(fields["description"], skill, others));
  for (const key of Object.keys(fields)) {
    if (FRONTMATTER_KEYS.has(key)) continue;
    const shown = secretIn([key]) === null ? ` \`${key}\`` : "";
    found.push(
      problemAt(MAIN, `The frontmatter key${shown} is not allowed in ${MAIN}.`),
    );
  }
  return found;
}

function descriptionProblems(
  description: unknown,
  skill: CheckedSkill,
  others: readonly OtherSkill[],
): SkillProblem[] {
  if (
    typeof description !== "string" ||
    description.trim() === "" ||
    // Trimmed, as it is stored.
    [...description.trim()].length > DESCRIPTION_MAX
  ) {
    const problem = `The description must be 1 to ${DESCRIPTION_MAX} characters.`;
    return [problemAt("description", problem)];
  }
  return others
    .filter(
      (other) =>
        other.status !== "archived" &&
        !(other.name === skill.name && other.scope === skill.scope) &&
        likeness(description, other.description) >= LIKENESS_LIMIT,
    )
    .map((other) =>
      warningAt(
        "description",
        `The description is close to that of the skill \`${other.name}\`.`,
      ),
    );
}

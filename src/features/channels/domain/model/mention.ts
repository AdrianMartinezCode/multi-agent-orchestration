// The mentions of a message: `@lead`, `@all`, `@<agent id>`, `@<task id>`. A
// mention is kept as the word after `@` and matched when an instance reads.

import { linesOf } from "../../../../core/shared/data-block.ts";
import type { Instance } from "./channel.ts";

/** A line that opens or closes a fenced block, and what follows the marks. */
const FENCE = /^\s*(`{3,}|~{3,})(.*)$/;

/** From a run of backticks to the next run of the same length. */
const CODE_SPAN = /(?<!`)(`+)(?!`)[\s\S]*?(?<!`)\1(?!`)/g;

// A dot is part of a name only before more of it, so a full stop is not. What
// stands before the `@` of an email address is no start of a mention.
const MENTION =
  /(?<![\p{L}\p{N}_.%+@-])@([\w-]+(?:\.[\w-]+)*)(?![\p{L}\p{N}_-])/gu;

/** The text outside fenced blocks, cut where no code span can go on. */
function paragraphs(text: string): string[] {
  const all: string[] = [];
  let current: string[] = [];
  let fence: string | null = null;
  const end = () => {
    all.push(current.join("\n"));
    current = [];
  };
  for (const line of linesOf(text)) {
    const [, marks = "", rest = ""] = FENCE.exec(line) ?? [];
    if (fence !== null) {
      if (marks.startsWith(fence) && rest.trim() === "") fence = null;
    } else if (marks && !(marks.startsWith("`") && rest.includes("`"))) {
      fence = marks;
      end();
    } else if (line.trim() === "") {
      end();
    } else {
      current.push(line);
    }
  }
  end();
  return all;
}

/**
 * The words mentioned in `text`, each once, in the order they first stand.
 * Code, email addresses and the author's own task are left out. A word may name
 * nobody: who it reaches is the reader's question.
 */
export function mentionsIn(text: string, authorTaskId: string): string[] {
  const words = paragraphs(text).flatMap((paragraph) =>
    Array.from(
      paragraph.replace(CODE_SPAN, " ").matchAll(MENTION),
      ([, word = ""]) => word,
    ),
  );
  return [...new Set(words)].filter((word) => word !== authorTaskId);
}

/** Whether `mention` means this instance. The author is the caller's to leave out. */
export function matches(mention: string, instance: Instance): boolean {
  if (mention === "all") return true;
  if (mention === "lead") return instance.ownsChannel;
  return mention === instance.agent || mention === instance.taskId;
}

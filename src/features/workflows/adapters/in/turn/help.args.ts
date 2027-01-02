// `help`: the guides of the two skills, read from their folders, so that an
// agent that cannot load skills reads the same words.

import { readFileSync } from "node:fs";
import type { Verb } from "./verb.args.ts";

const SKILLS = new URL(
  "../../../../../../agentbus/shared/skills/",
  import.meta.url,
);

const TOPICS: ReadonlyMap<string, { file: string; line: string }> = new Map([
  [
    "defining",
    {
      file: "defining-workflow-shapes/SKILL.md",
      line: "how to draw a graph: read it before your first one",
    },
  ],
  [
    "defining/format",
    {
      file: "defining-workflow-shapes/format.md",
      line: "every field of a graph",
    },
  ],
  [
    "defining/examples",
    {
      file: "defining-workflow-shapes/examples.md",
      line: "three whole graphs to start from",
    },
  ],
  [
    "defining/mistakes",
    {
      file: "defining-workflow-shapes/mistakes.md",
      line: "what `check` says most, and the cure",
    },
  ],
  [
    "running",
    {
      file: "running-workflows/SKILL.md",
      line: "how to start a run, what its messages ask of you, and how to report",
    },
  ],
]);

export const HELP: Verb = {
  name: "help",
  fields: {
    topic: {
      type: "text",
      description: "help: which guide; without it, the list of them",
    },
  },
  problems({ topic }) {
    return topic === undefined || TOPICS.has(topic)
      ? []
      : [`\`topic\` must be one of: ${[...TOPICS.keys()].join(", ")}.`];
  },
  run({ topic }) {
    const found = topic === undefined ? undefined : TOPICS.get(topic);
    if (!found) {
      return [
        "Topics of `help`:",
        ...[...TOPICS].map(([name, { line }]) => `- \`${name}\`: ${line}`),
      ].join("\n");
    }
    const text = readFileSync(new URL(found.file, SKILLS), "utf8");
    // The front matter is for who loads skills.
    return text.replace(/^---\n[\s\S]*?\n---\n/, "");
  },
};

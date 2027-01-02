// A definitions folder of a test's own: a builder agent with the skill `vitest`
// and the shared skill `tdd`, and the project's skill `release`.

import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

export const skillText = (name: string, description: string, body: string) =>
  `---\nname: ${name}\ndescription: ${description}\n---\n${body}\n`;

/** Makes the folder and gives its root; the caller removes it. */
export function skillDefinitions(): string {
  const root = mkdtempSync(join(tmpdir(), "skill-definitions-"));
  const files = {
    "agents/builder/agent.md":
      "---\nname: Builder\nrunner: claude-sdk\nworkspace: .\nskills: [vitest, shared:tdd]\ncan_message: []\n---\nBuild.\n",
    "agents/builder/skills/vitest/SKILL.md": skillText(
      "vitest",
      "Runs unit checks with Vitest.",
      "Run the file you changed.",
    ),
    "shared/skills/tdd/SKILL.md": skillText(
      "tdd",
      "Write a failing example before any code.",
      "Red, then green.",
    ),
    "skills/release/SKILL.md": skillText(
      "release",
      "Cuts a new version and publishes notes.",
      "Tag and push.",
    ),
  };
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  }
  return root;
}

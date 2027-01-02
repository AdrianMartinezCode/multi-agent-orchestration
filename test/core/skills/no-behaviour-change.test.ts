// The store changes no agent: what an agent loads comes from the definitions
// folder alone (docs/plan/skill-store/s1-store.md).

import { readFileSync, rmSync } from "node:fs";
import { join } from "node:path";
import { afterEach, expect, it } from "vitest";
import { SqliteDatabase } from "../../../src/adapters/out/sqlite/sqlite-database.ts";
import { ChangeSkillCommand } from "../../../src/features/skills/commands/change-skill/change-skill.command.ts";
import { SyncSeedSkillsCommand } from "../../../src/features/skills/commands/sync-seed-skills/sync-seed-skills.command.ts";
import { wireFeatures } from "../../../src/main/features.ts";
import { fsProject } from "../../support/agents.ts";
import {
  skillDefinitions,
  skillText,
} from "../../support/skill-definitions.ts";
import { featuresApi } from "../../support/tasks.ts";

let root = "";
afterEach(() => rmSync(root, { recursive: true, force: true }));

/** What `builder` would load: its listed skills and the text of each. */
const builderSkills = (agentsDir: string) => {
  const spec = fsProject(agentsDir).agents.find("builder");
  if (!spec?.skills) throw new Error("builder does not load");
  return spec.skills.map((skill) => {
    const name = skill.name.replace("shared:", "");
    const base = skill.shared ? join(agentsDir, "..", "shared") : spec.dir;
    const file = join(base, "skills", name, "SKILL.md");
    return { ...skill, text: readFileSync(file, "utf8") };
  });
};

it("loads builder's skills as with an empty store after vitest was edited in the store", () => {
  wireFeatures();
  root = skillDefinitions();
  const agentsDir = join(root, "agents");
  const project = fsProject(agentsDir);
  const empty = new SqliteDatabase(join(root, "empty.sqlite"));
  featuresApi({ store: empty, project });
  const before = builderSkills(agentsDir);

  const store = new SqliteDatabase(join(root, "edited.sqlite"));
  const { skills } = featuresApi({ store, project });
  skills.syncSeed.execute(new SyncSeedSkillsCommand());
  skills.change.execute(
    new ChangeSkillCommand(
      { kind: "human", id: "adrian", task: null },
      "vitest",
      1,
      [
        {
          path: "SKILL.md",
          text: skillText("vitest", "Edited in the store.", "Other steps."),
        },
      ],
      "Clearer.",
      false,
      true,
    ),
  );

  expect(store.skills.findByName("vitest")[0]?.publishedVersion).toBe(2);
  expect(builderSkills(agentsDir)).toEqual(before);
});

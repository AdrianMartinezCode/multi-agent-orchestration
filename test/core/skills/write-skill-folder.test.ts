import { describe, expect, it } from "vitest";
import { WriteSkillFolderCommand } from "../../../src/features/skills/commands/write-skill-folder/write-skill-folder.command.ts";
import { WriteSkillFolderUseCase } from "../../../src/features/skills/commands/write-skill-folder/write-skill-folder.use-case.ts";
import type { SkillFolderGateway } from "../../../src/features/skills/ports/out/skill-folder.gateway.ts";
import { filesOf } from "./support/skill-use-cases.ts";

describe("write-skill-folder", () => {
  it("writes the files to the folder, forced only when asked", () => {
    const written: unknown[] = [];
    const folders: SkillFolderGateway = {
      read: () => ({ files: [], problems: [] }),
      write: (...args) => {
        written.push(args);
      },
    };
    const write = new WriteSkillFolderUseCase(folders);
    const files = filesOf();

    write.execute(new WriteSkillFolderCommand("/out/demo", files, false));
    write.execute(new WriteSkillFolderCommand("/out/demo", files, true));

    expect(written).toEqual([
      ["/out/demo", files, false],
      ["/out/demo", files, true],
    ]);
  });
});

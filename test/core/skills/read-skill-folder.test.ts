import { describe, expect, it } from "vitest";
import type {
  SkillFolder,
  SkillFolderGateway,
} from "../../../src/features/skills/ports/out/skill-folder.gateway.ts";
import { ReadSkillFolderQuery } from "../../../src/features/skills/queries/read-skill-folder/read-skill-folder.query.ts";
import { ReadSkillFolderUseCase } from "../../../src/features/skills/queries/read-skill-folder/read-skill-folder.use-case.ts";
import { filesOf, gateway } from "./support/skill-use-cases.ts";

/** Gives `folder` for `/in`, and nothing for any other path. */
const reading = (folder: SkillFolder) => {
  const folders: SkillFolderGateway = {
    read: (dir) => (dir === "/in" ? folder : { files: [], problems: [] }),
    write: () => {
      throw new Error("a read writes nothing");
    },
  };
  return new ReadSkillFolderUseCase(folders, gateway).execute(
    new ReadSkillFolderQuery("/in"),
  );
};

describe("read-skill-folder", () => {
  it("gives the folder's files and the name SKILL.md says", () => {
    const files = filesOf("cut-release");

    expect(reading({ files, problems: [] })).toEqual({
      files,
      name: "cut-release",
      problems: [],
    });
  });

  it("gives no name when SKILL.md is missing or names none with a string", () => {
    const other = [{ path: "notes.md", text: "---\nname: demo\n---\nx\n" }];
    const numbered = [{ path: "SKILL.md", text: "---\nname: 7\n---\nx\n" }];

    expect(reading({ files: other, problems: [] }).name).toBeNull();
    expect(reading({ files: numbered, problems: [] }).name).toBeNull();
  });

  it("passes on the folder's problems", () => {
    const problems = [{ at: "link", problem: "It is a link." }];

    expect(reading({ files: filesOf(), problems }).problems).toEqual(problems);
  });
});

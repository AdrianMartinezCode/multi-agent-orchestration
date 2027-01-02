// `write-skill-folder`: makes a folder on disk hold a skill's files.
import type { WriteSkillFolderPort } from "../../ports/in/write-skill-folder.port.ts";
import type { SkillFolderGateway } from "../../ports/out/skill-folder.gateway.ts";
import type { WriteSkillFolderCommand } from "./write-skill-folder.command.ts";

export class WriteSkillFolderUseCase implements WriteSkillFolderPort {
  constructor(private readonly folders: Pick<SkillFolderGateway, "write">) {}

  execute({ dir, files, force }: WriteSkillFolderCommand): void {
    this.folders.write(dir, files, force);
  }
}

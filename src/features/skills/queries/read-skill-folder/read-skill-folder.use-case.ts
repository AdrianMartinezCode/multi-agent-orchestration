// `read-skill-folder`: a skill as a folder on disk, with the name its
// `SKILL.md` gives.
import type {
  ReadSkillFolderPort,
  SkillFolderRead,
} from "../../ports/in/read-skill-folder.port.ts";
import type { SkillContentGateway } from "../../ports/out/skill-content.gateway.ts";
import type { SkillFolderGateway } from "../../ports/out/skill-folder.gateway.ts";
import type { ReadSkillFolderQuery } from "./read-skill-folder.query.ts";

export class ReadSkillFolderUseCase implements ReadSkillFolderPort {
  constructor(
    private readonly folders: Pick<SkillFolderGateway, "read">,
    private readonly content: SkillContentGateway,
  ) {}

  execute({ dir }: ReadSkillFolderQuery): SkillFolderRead {
    const { files, problems } = this.folders.read(dir);
    const { frontmatter } = this.content.read(files);
    const data = "data" in frontmatter ? frontmatter.data : null;
    const name = (data as { name?: unknown } | null)?.name;
    return { files, problems, name: typeof name === "string" ? name : null };
  }
}

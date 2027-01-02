// The seed skills of a definitions folder: `skills/<name>/`, which wins, then
// `shared/skills/<name>/` and `agents/*/skills/<name>/`, whose copies of one
// name must be equal.
import { lstatSync, readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { SKILL_TAGS, type SkillTag } from "../../../domain/model/skill-tag.ts";
import type {
  SeedSkill,
  SeedSkillReader,
  SeedSkills,
} from "../../../ports/out/seed-skill.reader.ts";
import type {
  SkillFolder,
  SkillFolderProblem,
} from "../../../ports/out/skill-folder.gateway.ts";
import { FsSkillFolderGateway } from "./fs-skill-folder.gateway.ts";

const TAGS_FILE = "skills/tags.json";

/** One skill folder of a root; `at` is its path below the definitions folder. */
type Copy = { readonly name: string; readonly at: string };

const isTag = (value: unknown): value is SkillTag =>
  (SKILL_TAGS as readonly unknown[]).includes(value);

const sameFiles = (a: SkillFolder, b: SkillFolder) =>
  // Both sorted by path.
  JSON.stringify(a.files) === JSON.stringify(b.files);

export class FsSeedSkillReader implements SeedSkillReader {
  private readonly folders = new FsSkillFolderGateway();

  constructor(private readonly definitions: string) {}

  all(): SeedSkills {
    const problems: SkillFolderProblem[] = [];
    const first = this.skillsIn("skills", problems);
    const winners = new Set(first.map(({ name }) => name));
    const others = [
      "shared/skills",
      ...this.entries("agents", problems).map((id) => `agents/${id}/skills`),
    ]
      .flatMap((root) => this.skillsIn(root, problems))
      .filter(({ name }) => !winners.has(name));
    const byName = Map.groupBy([...first, ...others], ({ name }) => name);
    const skills: SeedSkill[] = [];
    for (const name of [...byName.keys()].sort()) {
      const skill = this.skill(name, byName.get(name) as Copy[], problems);
      if (skill) skills.push(skill);
    }
    return { skills, tags: this.tags(problems), problems };
  }

  /** The skill its copies agree on, or undefined with the problems told. */
  private skill(
    name: string,
    copies: readonly Copy[],
    problems: SkillFolderProblem[],
  ): SeedSkill | undefined {
    const read = copies.map(({ at }) => ({
      at,
      folder: this.folders.read(join(this.definitions, at)),
    }));
    const broken = read.flatMap(({ at, folder }) =>
      folder.problems.map((p) => ({
        at: p.at === "." ? at : `${at}/${p.at}`,
        problem: p.problem,
      })),
    );
    problems.push(...broken);
    if (broken.length > 0) return undefined;
    const [one, ...rest] = read as [(typeof read)[number], ...typeof read];
    const other = rest.find((r) => !sameFiles(one.folder, r.folder));
    if (other) {
      const problem = `\`${one.at}\` and \`${other.at}\` differ; make them equal or keep one.`;
      problems.push({ at: name, problem });
      return undefined;
    }
    return { name, files: one.folder.files };
  }

  /** The folders and links of a root; a link is a problem when it is read. */
  private skillsIn(root: string, problems: SkillFolderProblem[]): Copy[] {
    return this.entries(root, problems).map((name) => ({
      name,
      at: `${root}/${name}`,
    }));
  }

  /**
   * The names of the folders and links in `path`, none when it is missing. A
   * link on the way to it is not followed.
   */
  private entries(path: string, problems: SkillFolderProblem[]): string[] {
    try {
      let reached = this.definitions;
      for (const part of path.split("/")) {
        reached = join(reached, part);
        const stats = lstatSync(reached, { throwIfNoEntry: false });
        if (stats?.isSymbolicLink()) {
          const problem = "It is a link, which is not followed.";
          problems.push({ at: path, problem });
          return [];
        }
        if (!stats?.isDirectory()) return [];
      }
      return readdirSync(reached, { withFileTypes: true })
        .filter((e) => e.isDirectory() || e.isSymbolicLink())
        .map((e) => e.name)
        .sort();
    } catch (e) {
      const problem = `It cannot be read: ${(e as Error).message}`;
      problems.push({ at: path, problem });
      return [];
    }
  }

  private tags(
    problems: SkillFolderProblem[],
  ): ReadonlyMap<string, readonly SkillTag[]> {
    const tags = new Map<string, readonly SkillTag[]>();
    const wrong = (problem: string) =>
      problems.push({ at: TAGS_FILE, problem });
    // A `skills` that is a link or cannot be read was told of already.
    if (problems.some((p) => p.at === "skills")) return tags;
    const file = join(this.definitions, TAGS_FILE);
    let json: unknown;
    try {
      const stats = lstatSync(file, { throwIfNoEntry: false });
      if (!stats) return tags;
      if (!stats.isFile()) {
        wrong("It is not a file; a link is not followed.");
        return tags;
      }
      json = JSON.parse(readFileSync(file, "utf8"));
    } catch (e) {
      wrong(`It does not read as JSON: ${(e as Error).message}`);
      return tags;
    }
    if (typeof json !== "object" || json === null || Array.isArray(json)) {
      wrong('It must be an object: `{ "<skill>": ["<tag>"] }`.');
      return tags;
    }
    for (const [name, given] of Object.entries(json)) {
      if (!Array.isArray(given)) {
        wrong(`\`${name}\` needs a list of tags.`);
        continue;
      }
      for (const tag of given.filter((t) => !isTag(t))) {
        wrong(`\`${name}\` has ${JSON.stringify(tag)}, which is no tag.`);
      }
      tags.set(name, given.filter(isTag));
    }
    return tags;
  }
}

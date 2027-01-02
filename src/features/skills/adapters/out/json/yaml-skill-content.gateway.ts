// Reads a skill's files: SHA-256 over their texts, and `SKILL.md`'s frontmatter
// as the agent loader reads it.
import { createHash } from "node:crypto";
import { splitFrontmatter } from "../../../../../adapters/out/definitions/frontmatter.ts";
import { AgentConfigError } from "../../../../../core/shared/agent-config.error.ts";
import {
  type SkillSetItem,
  skillSetValue,
} from "../../../domain/model/skill-set.ts";
import type { SkillFile } from "../../../domain/model/skill-version.ts";
import type {
  SkillContent,
  SkillContentGateway,
} from "../../../ports/out/skill-content.gateway.ts";

const MAIN = "SKILL.md";

/** The SHA-256 (hex) of a text's UTF-8 bytes, under which a text is stored. */
export const textSha256 = (text: string): string =>
  createHash("sha256").update(text, "utf8").digest("hex");

const byPath = (a: SkillFile, b: SkillFile) =>
  a.path < b.path ? -1 : a.path > b.path ? 1 : 0;

function frontmatterOf(text: string | undefined): SkillContent["frontmatter"] {
  if (text === undefined) return { problem: `There is no ${MAIN}.` };
  try {
    return { data: splitFrontmatter(text, MAIN).data };
  } catch (err) {
    if (!(err instanceof AgentConfigError)) throw err;
    return { problem: err.problem };
  }
}

function descriptionOf(frontmatter: SkillContent["frontmatter"]): string {
  if (!("data" in frontmatter)) return "";
  const { data } = frontmatter;
  const description = (data as { description?: unknown } | null)?.description;
  return typeof description === "string" ? description.trim() : "";
}

export class YamlSkillContentGateway implements SkillContentGateway {
  read(files: readonly SkillFile[]): SkillContent {
    const read = files.toSorted(byPath).map(({ path, text }) => ({
      path,
      text,
      sha256: textSha256(text),
      bytes: Buffer.byteLength(text, "utf8"),
    }));
    const frontmatter = frontmatterOf(
      read.find((file) => file.path === MAIN)?.text,
    );
    const lines = read.map((file) => `${file.path}\0${file.sha256}\n`);
    return {
      files: read,
      contentHash: textSha256(`skill-v1\n${lines.join("")}`),
      description: descriptionOf(frontmatter),
      frontmatter,
    };
  }

  setHash(items: readonly SkillSetItem[]): string {
    return textSha256(skillSetValue(items));
  }
}

import { createHash } from "node:crypto";
import { describe, expect, it } from "vitest";
import { YamlSkillContentGateway } from "../../../src/features/skills/adapters/out/json/yaml-skill-content.gateway.ts";
import {
  pluginFolderOf,
  pluginFoldersOf,
  type SkillSetItem,
  skillSetValue,
} from "../../../src/features/skills/domain/model/skill-set.ts";

const item = (
  folder: string,
  name: string,
  contentHash: string,
): SkillSetItem => ({
  folder,
  skill: {
    skillId: `id-${name}`,
    name,
    version: 1,
    description: "",
    contentHash,
  },
});
const A = "a".repeat(64);
const B = "b".repeat(64);
const alpha = item("builder", "alpha", A);
const beta = item("shared", "beta", B);
const SPELLED = `set-v1\nbuilder\0alpha\0${A}\nshared\0beta\0${B}\n`;
const EXPECTED =
  "3c2a698f2827b22cd0829198657c17dba69bc80197d432bd7e5fc42601e7edd2";

describe("plugin folders of a skill set", () => {
  it("names the folder after the agent, or `shared`", () => {
    expect(pluginFolderOf("builder", false)).toBe("builder");
    expect(pluginFolderOf("builder", true)).toBe("shared");
  });

  it("lists each folder once, `shared` last", () => {
    const items = [beta, item("zed", "c", A), alpha, item("builder", "d", B)];

    expect(pluginFoldersOf(items)).toEqual(["builder", "zed", "shared"]);
  });
});

describe("skillSetValue", () => {
  it("spells one sorted line per item", () => {
    expect(skillSetValue([beta, alpha])).toBe(SPELLED);
  });

  it("writes a duplicate item once", () => {
    expect(skillSetValue([alpha, beta, alpha])).toBe(SPELLED);
  });
});

describe("YamlSkillContentGateway setHash", () => {
  const content = new YamlSkillContentGateway();

  it("is the same for any order of items", () => {
    expect(content.setHash([beta, alpha])).toBe(content.setHash([alpha, beta]));
  });

  it.each([
    ["a skill name", item("builder", "gamma", A)],
    ["a contentHash", item("builder", "alpha", B)],
    ["a folder", item("other", "alpha", A)],
  ])("differs when %s differs", (_what, changed) => {
    expect(content.setHash([changed, beta])).not.toBe(
      content.setHash([alpha, beta]),
    );
  });

  it("is the SHA-256 of the set's spelled value", () => {
    const hash = content.setHash([beta, alpha]);

    expect(hash).toBe(createHash("sha256").update(SPELLED).digest("hex"));
    expect(hash).toBe(EXPECTED);
  });
});

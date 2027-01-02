// Which published version of a skill a reference means.

import { describe, expect, it } from "vitest";
import {
  type PublishedSkillVersion,
  resolveSkill,
} from "../../../src/features/skills/domain/model/skill-catalogue.ts";

const entry = (
  version: number,
  change: Partial<PublishedSkillVersion> = {},
): PublishedSkillVersion => ({
  skillId: "s1",
  name: "x",
  scope: "global",
  status: "active",
  publishedVersion: 2,
  version,
  description: `Version ${version}.`,
  contentHash: `hash-${version}`,
  ...change,
});

/** Versions 1 and 2 were published, 2 is; 3, a draft, is not in the list. */
const versions = [entry(1), entry(2)];

const found = (version: number) => ({
  skillId: "s1",
  name: "x",
  version,
  description: `Version ${version}.`,
  contentHash: `hash-${version}`,
});

const miss = (kind: "absent" | "refused") => ({
  kind,
  problem: expect.any(String),
});

describe("resolveSkill", () => {
  it.each([
    ["x", 2],
    ["shared:x", 2],
    ["x@1", 1],
    ["x@2", 2],
    ["shared:x@1", 1],
  ])("gives for %s version %i", (ref, version) => {
    expect(resolveSkill(versions, ref)).toStrictEqual(found(version));
  });

  it("gives the published version after a rollback, not the highest", () => {
    const back = [
      entry(1, { publishedVersion: 1 }),
      entry(2, { publishedVersion: 1 }),
    ];
    expect(resolveSkill(back, "x")).toStrictEqual(found(1));
    expect(resolveSkill(back, "x@2")).toStrictEqual(found(2));
  });

  it("gives the global skill when other scopes have the name too", () => {
    const all = [
      entry(2),
      entry(2, { skillId: "p", scope: "plugin:p" }),
      entry(2, { skillId: "j", scope: "project:p1" }),
    ];
    expect(resolveSkill(all, "x")).toStrictEqual(found(2));
  });

  it("refuses a version that was never published", () => {
    expect(resolveSkill(versions, "x@3")).toStrictEqual(miss("refused"));
  });

  it.each(["x", "shared:x", "x@1"])(
    "refuses %s of an archived skill",
    (ref) => {
      const archived = versions.map((v) => ({
        ...v,
        status: "archived" as const,
      }));
      expect(resolveSkill(archived, ref)).toStrictEqual(miss("refused"));
    },
  );

  it("refuses a skill that only a project has", () => {
    const project = [entry(2, { scope: "project:p1" })];
    expect(resolveSkill(project, "x")).toStrictEqual(miss("refused"));
  });

  it("refuses a reference with a plugin", () => {
    const plugin = [...versions, entry(2, { skillId: "p", scope: "plugin:p" })];
    expect(resolveSkill(plugin, "p.x")).toStrictEqual(miss("refused"));
    expect(resolveSkill(plugin, "shared:p.x")).toStrictEqual(miss("refused"));
  });

  it.each(["nope", "nope@1"])("has no skill for the unknown %s", (ref) => {
    expect(resolveSkill(versions, ref)).toStrictEqual(miss("absent"));
  });

  it("has no skill for a name that only a plugin has", () => {
    const plugin = [entry(2, { scope: "plugin:p" })];
    expect(resolveSkill(plugin, "x")).toStrictEqual(miss("absent"));
  });

  it("has no skill for a text that is no reference", () => {
    expect(resolveSkill(versions, "My_Skill")).toStrictEqual(miss("absent"));
  });
});

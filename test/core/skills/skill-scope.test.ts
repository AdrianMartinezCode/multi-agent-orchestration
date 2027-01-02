import { describe, expect, it } from "vitest";
import { isSkillScope } from "../../../src/features/skills/domain/model/skill-scope.ts";

describe("isSkillScope", () => {
  it.each(["global", "plugin:x", "project:x"])("accepts %j", (text) => {
    expect(isSkillScope(text)).toBe(true);
  });

  it.each([
    "",
    "Global",
    "plugin:",
    "project:",
    "project: ",
    "project: x",
    "plugin:x ",
    "team:x",
  ])("refuses %j", (text) => {
    expect(isSkillScope(text)).toBe(false);
  });
});

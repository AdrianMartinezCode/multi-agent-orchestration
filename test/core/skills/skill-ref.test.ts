import { describe, expect, it } from "vitest";
import {
  isSkillName,
  readSkillRef,
} from "../../../src/features/skills/domain/model/skill-ref.ts";

const ref = (name: string, over = {}) => ({
  shared: false,
  plugin: null,
  name,
  version: null,
  ...over,
});

describe("isSkillName", () => {
  it.each(["a", "7", "review-code", "a1-2b-3", "a".repeat(64)])(
    "accepts %s",
    (name) => {
      expect(isSkillName(name)).toBe(true);
    },
  );

  it.each([
    "",
    "a".repeat(65),
    "-a",
    "a-",
    "a--b",
    "Review",
    "a_b",
    "a b",
    "a.b",
    "a\n",
  ])("refuses %j", (name) => {
    expect(isSkillName(name)).toBe(false);
  });
});

describe("readSkillRef", () => {
  it.each([
    ["review", ref("review")],
    ["shared:review", ref("review", { shared: true })],
    ["my-plugin.review", ref("review", { plugin: "my-plugin" })],
    ["review@3", ref("review", { version: 3 })],
    [
      "shared:p2.review-code@120",
      ref("review-code", { shared: true, plugin: "p2", version: 120 }),
    ],
  ])("reads %s", (text, expected) => {
    expect(readSkillRef(text)).toEqual(expected);
  });

  it.each([
    "",
    " review",
    "review ",
    "my review",
    "Review",
    "a--b",
    "other:review",
    "shared:",
    ".review",
    "plugin.",
    "a.b.c",
    "@1",
    "review@",
    "review@0",
    "review@01",
    "review@-1",
    "review@1.5",
    "review@9007199254740992",
  ])("reads nothing from %j", (text) => {
    expect(readSkillRef(text)).toBeNull();
  });
});

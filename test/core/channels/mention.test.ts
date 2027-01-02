import { describe, expect, it } from "vitest";
import type { Instance } from "../../../src/features/channels/domain/model/channel.ts";
import {
  matches,
  mentionsIn,
} from "../../../src/features/channels/domain/model/mention.ts";

const read = (text: string) => mentionsIn(text, "t_self");

const instance = (over: Partial<Instance> = {}): Instance => ({
  taskId: "t_1",
  agent: "builder",
  ownsChannel: false,
  ...over,
});

describe("mentionsIn", () => {
  it.each(["lead", "all", "builder", "audio.mixer", "t_1a2b", "eval-judge"])(
    "finds @%s",
    (word) => {
      expect(read(`ask @${word} now`)).toEqual([word]);
    },
  );

  it.each([".", ",", ":", "?", ")"])(
    "leaves a following %j out of the word",
    (mark) => {
      expect(read(`ask @audio.mixer${mark}`)).toEqual(["audio.mixer"]);
    },
  );

  it.each(["@lead go", "go\n@lead", "go (@lead)"])(
    "finds the mention in %j",
    (text) => {
      expect(read(text)).toEqual(["lead"]);
    },
  );

  it("gives each word once, in the order first seen", () => {
    expect(read("@builder @lead @builder @all @lead")).toEqual([
      "builder",
      "lead",
      "all",
    ]);
  });

  it("leaves out an inline code span", () => {
    expect(read("run `ping @lead` now")).toEqual([]);
  });

  it("leaves out a double-backtick span holding a single backtick", () => {
    expect(read("run ``a ` @lead`` now")).toEqual([]);
  });

  it.each(["```", "~~~"])("leaves out a block fenced with %s", (fence) => {
    expect(read(`see\n${fence}ts\n@lead\n${fence}\nend`)).toEqual([]);
  });

  it("hides the rest of the text after an unclosed fence", () => {
    expect(read("@all\n```\n@lead\n\n@builder")).toEqual(["all"]);
  });

  it("reads the text after a closed fence", () => {
    expect(read("```\n@lead\n```\n@builder")).toEqual(["builder"]);
  });

  it("reads the text between two code spans", () => {
    expect(read("`@lead` @builder `@all`")).toEqual(["builder"]);
  });

  it("hides nothing after a single unmatched backtick", () => {
    expect(read("a ` b @lead")).toEqual(["lead"]);
  });

  it("does not let a code span cross a blank line", () => {
    expect(read("a ` b\n\n@lead ` c")).toEqual(["lead"]);
  });

  it.each(["me@example.com", "first.last+x@lead.dev", "@@lead"])(
    "finds nothing in %j",
    (text) => {
      expect(read(text)).toEqual([]);
    },
  );

  it("leaves out the author's own task id and keeps another", () => {
    expect(mentionsIn("@t_self @t_other", "t_self")).toEqual(["t_other"]);
  });

  it("returns an unknown word as written", () => {
    expect(read("hi @nobody")).toEqual(["nobody"]);
  });

  it("finds nothing when a non-ASCII letter follows the word", () => {
    expect(read("hi @josé")).toEqual([]);
  });
});

describe("matches", () => {
  it("means with lead only an instance that owns the channel", () => {
    expect(matches("lead", instance({ ownsChannel: true }))).toBe(true);
    expect(matches("lead", instance())).toBe(false);
    expect(matches("lead", instance({ agent: "lead" }))).toBe(false);
  });

  it("means with all any instance", () => {
    expect(matches("all", instance())).toBe(true);
    expect(matches("all", instance({ ownsChannel: true }))).toBe(true);
  });

  it("means with an agent id every instance of that agent and no other", () => {
    expect(matches("builder", instance())).toBe(true);
    // One that starts later is just another instance of the agent.
    expect(matches("builder", instance({ taskId: "t_later" }))).toBe(true);
    expect(matches("builder", instance({ agent: "tester" }))).toBe(false);
  });

  it("means with a task id only that instance", () => {
    expect(matches("t_1", instance())).toBe(true);
    expect(matches("t_1", instance({ taskId: "t_2" }))).toBe(false);
  });
});

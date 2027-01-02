// Who is offered the `channel` tool by the server: nobody without `--channel-tool`.
import { expect, it } from "vitest";
import { channelAudience } from "../../src/main/stack-services.ts";

const AGENTS = ["lead", "builder"];
const shownTo = (named?: readonly string[]) => {
  const audience = channelAudience(named);
  return AGENTS.filter((id) => audience("channel", id));
};

it("offers channel to nobody without the option or when it names nobody", () => {
  expect(shownTo()).toEqual([]);
  expect(shownTo([])).toEqual([]);
});

it("offers channel to the agents the option names, or to all with *", () => {
  expect(shownTo(["lead"])).toEqual(["lead"]);
  expect(shownTo(["*"])).toEqual(AGENTS);
});

it("offers no other tool through the channel audience", () => {
  expect(channelAudience(["*"])("workflow", "lead")).toBe(false);
});

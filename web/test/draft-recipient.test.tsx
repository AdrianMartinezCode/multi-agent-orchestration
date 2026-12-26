// @vitest-environment jsdom
// The unsent message's chosen recipient is kept with its draft, per conversation.
import { act, screen, within } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import {
  click,
  enter,
  FakeSource,
  fieldValue,
  message,
  messageBox,
  newThread,
  openThread,
  ready,
  settle,
  stubPage,
  type,
  world,
} from "./page-harness.tsx";

stubPage();

const recipient = (where = "main thread") =>
  screen.getByRole("combobox", {
    name: new RegExp(`^Writing in ${where} to`),
  });
const sentTo = () =>
  world.posts.filter((p) => p.path === "/api/messages").map((p) => p.body.to);

describe("the chosen recipient is kept with the draft", () => {
  it("keeps New thread's recipient and text across a visit to a thread, and sends to it", async () => {
    await ready();
    await newThread();
    type(recipient(), "coder");
    type(messageBox(), "for the coder");
    await openThread("Plan the work");
    await newThread();
    expect(fieldValue(messageBox())).toBe("for the coder");
    expect(fieldValue(recipient())).toBe("coder");
    await enter(messageBox());
    await settle();
    expect(sentTo()).toEqual(["coder"]);
  });

  it("keeps a thread's recipient and text across opening and closing a subconversation", async () => {
    world.log.push(
      message({
        id: "m2",
        from: "planner",
        to: "coder",
        body: "Write it",
        createdAt: "2026-12-01T10:00:01.000Z",
      }),
    );
    await ready();
    type(recipient(), "coder");
    type(messageBox(), "for the coder");
    await click(screen.getByRole("button", { name: "Open planner ↔ coder" }));
    await settle();
    expect(recipient("planner ↔ coder")).toBeTruthy();
    const details = screen.getByRole("complementary", { name: "Details" });
    await click(within(details).getByRole("button", { name: "Close" }));
    await settle();
    expect(fieldValue(messageBox())).toBe("for the coder");
    expect(fieldValue(recipient())).toBe("coder");
  });

  it("falls back to the default agent when the kept recipient no longer exists", async () => {
    await ready();
    await newThread();
    type(recipient(), "coder");
    type(messageBox(), "for the coder");
    await openThread("Plan the work");
    world.agents = world.agents.filter((a) => a.id !== "coder");
    // A reconnect of the live stream reloads the agents.
    const live = FakeSource.all.find((s) => s.url === "/api/events");
    live?.onopen?.();
    live?.onopen?.();
    await settle();
    await newThread();
    expect(
      within(recipient()).queryByRole("option", { name: /coder/i }),
    ).toBeNull();
    expect(fieldValue(recipient())).toBe("planner");
    expect(fieldValue(messageBox())).toBe("for the coder");
    await enter(messageBox());
    await settle();
    expect(sentTo()).toEqual(["planner"]);
  });
});

/** A message from the human to `to` joins t1 over the live stream. */
const wroteTo = async (to: string) => {
  const live = FakeSource.all.find((s) => s.url === "/api/events");
  if (!live) throw new Error("no live stream");
  const row = message({ id: "m5", to, body: "Also this" });
  if (row.type !== "message") throw new Error("not a message");
  await act(async () =>
    live.emit("message_queued", {
      type: "message_queued",
      message: row.message,
    }),
  );
  await settle();
};

describe("a draft goes to the agent the picker showed when it was written", () => {
  it("keeps the default recipient the human never touched when the default changes", async () => {
    await ready();
    type(messageBox(), "for the planner");
    await wroteTo("coder");
    await openThread("Build failed");
    await openThread("Plan the work");
    expect(fieldValue(messageBox())).toBe("for the planner");
    expect(fieldValue(recipient())).toBe("planner");
    await enter(messageBox());
    await settle();
    expect(sentTo()).toEqual(["planner"]);
  });

  it.each([
    ["emptied", async () => void type(messageBox(), "")],
    ["sent", () => enter(messageBox())],
  ])("follows the new default again once that draft is %s", async (_, done) => {
    await ready();
    type(messageBox(), "for the planner");
    await wroteTo("coder");
    expect(fieldValue(recipient())).toBe("planner");
    await done();
    await settle();
    expect(fieldValue(recipient())).toBe("coder");
  });
});

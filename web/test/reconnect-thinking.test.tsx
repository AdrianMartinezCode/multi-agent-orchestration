// @vitest-environment jsdom
// A reload after a reconnect drops the "thinking" rows of turns that ended
// unseen (ADR 0017).
import { act } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import {
  FakeSource,
  json,
  message,
  ready,
  settle,
  stubPage,
  world,
} from "./page-harness.tsx";

stubPage();

const live = () => {
  const source = FakeSource.all.find((s) => s.url === "/api/events");
  if (!source) throw new Error("no live stream");
  return source;
};
/** A turn starts on a message the log will not hold. */
const turnStarted = async (id: string, agent: string) => {
  const row = message({ id, to: agent, body: `Work ${id}` });
  if (row.type !== "message") throw new Error("not a message");
  await act(async () =>
    live().emit("turn_started", {
      type: "turn_started",
      agent,
      message: row.message,
    }),
  );
};
/** Past the debounced refetch of the agents that live events cause. */
const debounced = () =>
  act(() => new Promise<void>((r) => setTimeout(r, 220)));
/** The first open is the connection; the second is a reconnect, which reloads. */
const reconnect = async () => {
  await act(async () => {
    live().onopen?.();
    live().onopen?.();
  });
  await settle();
};
/** The agents the conversation says are thinking. */
const thinking = () =>
  [...document.querySelectorAll(".line.thinking b")].map((e) => e.textContent);
const run = (id: string, running: number) => {
  world.agents = world.agents.map((a) =>
    a.id === id ? { ...a, running } : a,
  );
};

describe("thinking rows after a reload on reconnect", () => {
  it("drops the row of an agent with no running turn", async () => {
    await ready();
    await turnStarted("m7", "planner");
    await debounced();
    // The refetch during live events drops nothing.
    expect(thinking()).toEqual(["planner"]);
    await reconnect();
    expect(thinking()).toEqual([]);
  });

  it("keeps the row of an agent with a running turn, and drops the other's", async () => {
    await ready();
    run("coder", 1);
    await turnStarted("m7", "planner");
    await turnStarted("m8", "coder");
    await debounced();
    await reconnect();
    expect(thinking()).toEqual(["coder"]);
  });

  it("keeps a turn that started after the reload began, whatever that reload's answer says", async () => {
    await ready();
    await turnStarted("m7", "planner");
    await debounced();
    // The reload's /api/agents answer is held back; it knows of no running turn.
    const stale = world.agents;
    let answer = () => {};
    let held = false;
    world.answer = (path) => {
      if (path !== "/api/agents" || held) return undefined;
      held = true;
      return new Promise<Response>((r) => {
        answer = () => r(json(stale));
      });
    };
    await reconnect();
    await turnStarted("m8", "coder");
    await act(async () => answer());
    await settle();
    expect(thinking()).toEqual(["coder"]);
    // Nor does the refetch that the new turn causes drop it.
    await debounced();
    expect(thinking()).toEqual(["coder"]);
  });
});

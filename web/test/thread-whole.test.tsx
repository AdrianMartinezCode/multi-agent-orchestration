// @vitest-environment jsdom
// The page's log is the newest 1,000 rows: an opened thread fetches its own.
import { act, render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { App } from "../src/App.tsx";
import {
  click,
  FakeSource,
  fail,
  json,
  message,
  openThread,
  settle,
  stubPage,
  type,
  world,
} from "./page-harness.tsx";

stubPage();

const OLDER = message({
  id: "m0",
  body: "Older question",
  createdAt: "2026-11-01T10:00:00.000Z",
});
const SHARED = message({});
const filler = (n: number) =>
  Array.from({ length: n }, (_, i) =>
    message({ id: `f${i}`, thread: "t9", body: `filler ${i}` }),
  );

/** A cut log of 1,000 rows, and `answer` for the query of thread t1. */
const cutLog = (answer: () => Response | Promise<Response>) => {
  world.log = [...filler(999), SHARED];
  world.answer = (path) => {
    const url = new URL(path, "http://page");
    return url.pathname === "/api/log" &&
      url.searchParams.get("thread") === "t1"
      ? answer()
      : undefined;
  };
};
const open = async () => {
  render(<App />);
  await settle();
  await openThread("Plan the work");
};
const bodies = () =>
  [...document.querySelectorAll("main.thread .body p")].map(
    (p) => p.textContent,
  );

describe("a thread older than the page's log", () => {
  it("shows the whole thread, each message once, in time order", async () => {
    let respond: (r: Response) => void = () => {};
    cutLog(() => new Promise<Response>((r) => (respond = r)));
    await open();
    await act(async () =>
      FakeSource.all[0]?.emit("message_queued", {
        type: "message_queued",
        message: (
          message({
            id: "m5",
            body: "Live reply",
            createdAt: "2026-12-02T10:00:00.000Z",
          }) as { message: unknown }
        ).message,
      }),
    );
    respond(json([OLDER, SHARED]));
    await settle();
    expect(bodies()).toEqual(["Older question", "Plan the work", "Live reply"]);
  });

  it("says it is loading the whole thread", async () => {
    cutLog(() => new Promise<Response>(() => {}));
    await open();
    expect(screen.getByText("Loading the whole thread…")).toBeTruthy();
  });

  it("says why the whole thread did not load, and tries again", async () => {
    let calls = 0;
    let broken = true;
    cutLog(() => {
      calls++;
      return broken ? fail("disk is full") : json([OLDER, SHARED]);
    });
    await open();
    expect(document.querySelector("main.thread")?.textContent).toContain(
      "Could not load the whole thread: disk is full",
    );
    const before = calls;
    broken = false;
    await click(screen.getByRole("button", { name: "Try again" }));
    await settle();
    expect(calls).toBe(before + 1);
    expect(bodies()).toEqual(["Older question", "Plan the work"]);
  });

  it("says where agent names are searched when a search finds nothing", async () => {
    cutLog(() => json([SHARED]));
    await open();
    type(screen.getByRole("searchbox", { name: "Search threads" }), "zzz");
    expect(
      screen.getByRole("navigation", { name: "Threads" }).textContent,
    ).toContain(
      "Agent names are searched only in the newest 1,000 log rows and in the open thread.",
    );
  });
});

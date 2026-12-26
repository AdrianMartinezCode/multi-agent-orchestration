// @vitest-environment jsdom
// An error notice belongs to where it happened: leaving New thread drops it,
// while the thread picked by itself on load does not.
import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { App } from "../src/App.tsx";
import {
  enter,
  fail,
  json,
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

describe("the error notice and a change of thread", () => {
  it("drops the error of a failed send in New thread on opening a thread", async () => {
    world.answer = (path, method) =>
      path === "/api/messages" && method === "POST"
        ? fail("post exploded")
        : undefined;
    await ready();
    await newThread();
    type(messageBox(), "hello");
    await enter(messageBox());
    await settle();
    expect(screen.getByRole("alert").textContent).toContain("post exploded");
    await openThread("Plan the work");
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it("keeps an error shown on load when a thread is selected by itself", async () => {
    let answerLog = () => {};
    const log = new Promise<Response>((r) => {
      answerLog = () => r(json(world.log));
    });
    world.answer = (path) => {
      if (path === "/api/teams") return fail("teams exploded");
      return path.startsWith("/api/log") ? log : undefined;
    };
    render(<App />);
    await settle();
    expect(screen.getByRole("alert").textContent).toContain("teams exploded");
    answerLog();
    await screen.findByText("Plan the work", { selector: ".body p" });
    await settle();
    expect(screen.getByRole("alert").textContent).toContain("teams exploded");
  });
});

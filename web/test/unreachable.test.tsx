// @vitest-environment jsdom
// A request that never reached the server says what did not happen.
import { screen } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { api } from "../src/api.ts";
import {
  AT,
  click,
  enter,
  messageBox,
  ready,
  settle,
  stubPage,
  type,
  world,
} from "./page-harness.tsx";

stubPage();

const down = () => Promise.reject(new TypeError("Failed to fetch"));
const page = () => document.body.textContent;

describe("when the server cannot be reached", () => {
  it.each([
    [
      "a message",
      () => api.post({ to: "planner", body: "hi" }),
      "Message not sent: the server cannot be reached. Your text is kept.",
    ],
    [
      "a task answer",
      () => api.replyTask("t_1", "yes", 3),
      "Answer not sent: the server cannot be reached. Your text is kept.",
    ],
    [
      "an approval",
      () => api.decide("a_1", true),
      "Approval not sent: the server cannot be reached.",
    ],
    [
      "a task cancel",
      () => api.cancelTask("t_1"),
      "Task not cancelled: the server cannot be reached.",
    ],
    ["a read", () => api.agents(), "The server cannot be reached."],
  ])("says so for %s", async (_, request, said) => {
    vi.stubGlobal("fetch", down);
    await expect(request()).rejects.toMatchObject({ message: said });
  });

  it("leaves the failed action's message on the page", async () => {
    world.questions = [
      {
        id: "q_1",
        agent: "planner",
        thread: "t1",
        question: "Ship it?",
        options: ["Yes"],
        multiple: false,
        createdAt: AT,
        status: "pending",
      } as unknown as (typeof world.questions)[number],
    ];
    let gone = false;
    world.answer = (path, method) =>
      gone || (method === "POST" && path === "/api/messages")
        ? down()
        : undefined;
    await ready();

    type(messageBox(), "Carry on");
    await enter(messageBox());
    await settle();
    expect(page()).toContain(
      "Message not sent: the server cannot be reached. Your text is kept.",
    );
    expect(page()).not.toContain("Failed to fetch");

    // The answer fails, and so does the reload that follows it.
    gone = true;
    await click(
      screen.getAllByRole("button", { name: "Yes" })[0] as HTMLElement,
    );
    await settle();
    expect(page()).toContain("Answer not sent: the server cannot be reached.");
    expect(page()).not.toContain("Failed to fetch");
  });
});

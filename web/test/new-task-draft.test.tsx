// @vitest-environment jsdom
// The new task's unsent text and chosen agent outlast a change of view.
import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import { App } from "../src/App.tsx";
import {
  click,
  fieldValue,
  settle,
  stubPage,
  task,
  type,
  world,
} from "./page-harness.tsx";

stubPage();

const openTasks = async () => {
  window.history.replaceState(null, "", "/tasks");
  render(<App />);
  await settle();
};
const leaveAndReturn = async () => {
  await click(screen.getByRole("link", { name: /^Threads/ }));
  await settle();
  await click(screen.getByRole("link", { name: /^Tasks/ }));
  await settle();
};
const box = () => screen.getByRole("textbox", { name: "task" });
const agent = () => screen.getByRole("combobox", { name: /^New task for/ });

describe("the new task form across a change of view", () => {
  it("keeps the unsent text and shows the form again", async () => {
    world.tasks = [task()];
    await openTasks();
    await click(screen.getByRole("button", { name: "New task" }));
    type(box(), "write the docs");
    await leaveAndReturn();
    const kept = screen.queryByRole("textbox", { name: "task" });
    expect(kept && fieldValue(kept)).toBe("write the docs");
  });

  it("keeps the chosen agent", async () => {
    // With no tasks the form is always there, so only the choice is at stake.
    await openTasks();
    type(agent(), "coder");
    type(box(), "write the docs");
    await leaveAndReturn();
    expect(fieldValue(agent())).toBe("coder");
  });
});

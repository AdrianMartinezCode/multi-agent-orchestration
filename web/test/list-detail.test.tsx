// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ListDetail } from "../src/components/ListDetail.tsx";

afterEach(cleanup);

const show = (picked: boolean, onBack = () => {}) =>
  render(
    <ListDetail
      className="tasks-view"
      list={<p>the list</p>}
      detail={<p>the detail</p>}
      picked={picked}
      back={{ view: "tasks", id: null }}
      backLabel="Tasks"
      onBack={onBack}
    />,
  );

describe("ListDetail", () => {
  it("marks the picked state so a phone shows the detail alone", () => {
    const { container } = show(true);
    expect(container.querySelector(".ld.picked")).toBeTruthy();
    cleanup();
    expect(show(false).container.querySelector(".picked")).toBeNull();
  });

  it("has a ‹ Back link to the list's address that does not reload", () => {
    const onBack = vi.fn();
    show(true, onBack);
    const link = screen.getByRole("link", { name: "‹ Tasks" });
    expect(link.getAttribute("href")).toBe("/tasks");
    fireEvent.click(link);
    expect(onBack).toHaveBeenCalledOnce();
  });
});
